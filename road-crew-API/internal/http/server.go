package httpx

import (
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"github.com/road-crew/api/internal/account"
	"github.com/road-crew/api/internal/auth"
	"github.com/road-crew/api/internal/billing"
	"github.com/road-crew/api/internal/bus"
	"github.com/road-crew/api/internal/club"
	"github.com/road-crew/api/internal/history"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/media"
	"github.com/road-crew/api/internal/moderation"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/schedule"
	"github.com/road-crew/api/internal/user"
)

type Server struct {
	Log      *slog.Logger
	Pool     *pgxpool.Pool
	Redis    *redis.Client
	Auth     *auth.Verifier
	Users    *user.Service
	Rides    *ride.Service
	Accounts *account.Service
	Live     *location.Service
	History  *history.Service
	Push     *push.Service
	Clubs    *club.Service
	Bus      *bus.Bus
	// Reporting and blocking, which every screen with someone else's words on
	// it needs a way into.
	Moderation *moderation.Service
	Schedules  *schedule.Service
	// Nil when photo uploads are not configured; the club still works.
	Media *media.Service
	// Nil until the store products exist; Pro is then granted by hand.
	Billing *billing.Service
	// Browser origins allowed to read the public ride preview.
	WebOrigins []string
}

func (s *Server) Router() http.Handler {
	if len(s.WebOrigins) == 0 {
		// Not fatal, but the website's ride preview silently stops working.
		s.Log.Warn("no WEB_ORIGINS configured: the public ride preview cannot be read from a browser")
	}
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.Recoverer)
	r.Use(s.logRequests)
	r.Use(exceptWebSocket(middleware.Timeout(30 * time.Second)))

	r.Get("/healthz", s.handleHealthz)
	r.Get("/readyz", s.handleReadyz)
	// RevenueCat authenticates with its own shared secret, not a rider's token.
	r.Post("/v1/webhooks/revenuecat", s.handleBillingWebhook)
	r.With(withCORS(s.WebOrigins)).
		Get("/v1/join/{code}", s.handleJoinPreview)
	r.With(withCORS(s.WebOrigins)).
		Options("/v1/join/{code}", s.handleJoinPreview)
	r.With(withCORS(s.WebOrigins)).
		Get("/v1/club/{code}", s.handleClubPreview)
	r.With(withCORS(s.WebOrigins)).
		Options("/v1/club/{code}", s.handleClubPreview)

	r.Group(func(r chi.Router) {
		r.Use(s.requireAuth)
		r.Post("/v1/users/me", s.handleUpsertMe)
		r.Get("/v1/users/me", s.handleGetMe)
		r.Patch("/v1/users/me", s.handlePatchMe)
		r.Delete("/v1/users/me", s.handleDeleteMe)

		r.Post("/v1/rides", s.handleCreateRide)
		r.Get("/v1/rides", s.handleListRides)
		r.Get("/v1/rides/{id}", s.handleGetRide)
		r.Patch("/v1/rides/{id}", s.handleUpdateRide)
		r.Post("/v1/rides/{id}/join", s.handleJoinRide)
		r.Post("/v1/rides/{id}/leave", s.handleLeaveRide)
		r.Post("/v1/rides/{id}/start", s.handleStartRide)
		r.Post("/v1/rides/{id}/end", s.handleEndRide)
		r.Post("/v1/rides/{id}/cancel", s.handleCancelRide)
		r.Get("/v1/rides/{id}/invite", s.handleRideInvite)
		r.Post("/v1/rides/{id}/invite/rotate", s.handleRotateInvite)
		r.Delete("/v1/rides/{id}/members/{userId}", s.handleKickMember)
		r.Post("/v1/rides/{id}/owner", s.handleTransferOwner)
		r.Post("/v1/rides/{id}/voice/token", s.handleVoiceToken)

		r.Put("/v1/rides/{id}/location", s.handlePutLocation)
		r.Get("/v1/rides/{id}/locations", s.handleGetLocations)
		r.Get("/v1/rides/{id}/ws", s.handleRideWS)
		r.Post("/v1/rides/{id}/sos", s.handleSOS)

		r.Get("/v1/history", s.handleListHistory)
		r.Get("/v1/history/stats", s.handleRideStats)
		r.Get("/v1/history/{id}", s.handleGetHistory)
		r.Get("/v1/history/{id}/gpx", s.handleRideGPX)

		r.Post("/v1/schedules", s.handleCreateSchedule)
		r.Get("/v1/schedules", s.handleListSchedules)
		r.Post("/v1/schedules/{id}/active", s.handleSetScheduleActive)
		r.Delete("/v1/schedules/{id}", s.handleDeleteSchedule)

		r.Post("/v1/billing/sync", s.handleBillingSync)

		r.Post("/v1/push/tokens", s.handleRegisterPushToken)
		r.Delete("/v1/push/tokens", s.handleDeletePushToken)
		r.Get("/v1/notifications", s.handleListNotifications)
		r.Post("/v1/notifications/read", s.handleReadNotifications)

		r.Post("/v1/clubs", s.handleCreateClub)
		r.Get("/v1/clubs", s.handleListClubs)
		r.Get("/v1/clubs/{id}", s.handleGetClub)
		r.Patch("/v1/clubs/{id}", s.handleUpdateClub)
		r.Delete("/v1/clubs/{id}", s.handleDeleteClub)
		r.Get("/v1/clubs/{id}/invite", s.handleClubInvite)
		r.Post("/v1/clubs/{id}/invite/rotate", s.handleRotateClubInvite)
		r.Post("/v1/clubs/{id}/join", s.handleJoinClub)
		r.Post("/v1/clubs/{id}/leave", s.handleLeaveClub)
		r.Get("/v1/clubs/{id}/members", s.handleListClubMembers)
		r.Post("/v1/clubs/{id}/members/{userId}/role", s.handleSetClubRole)
		r.Delete("/v1/clubs/{id}/members/{userId}", s.handleBanClubMember)
		r.Get("/v1/clubs/{id}/channels", s.handleListChannels)
		r.Post("/v1/clubs/{id}/channels", s.handleCreateChannel)
		r.Get("/v1/clubs/{id}/pinned", s.handleListPinned)
		r.Get("/v1/clubs/{id}/rides", s.handleListClubRides)
		r.Post("/v1/clubs/{id}/rides", s.handleScheduleClubRide)
		r.Post("/v1/clubs/{id}/media", s.handleClubMedia)
		r.Get("/v1/clubs/{id}/ws", s.handleClubWS)

		// Channels and posts carry their own UUID, and authorisation is
		// derived from it, so they do not hang off the club path.
		r.Patch("/v1/channels/{channelId}", s.handleUpdateChannel)
		r.Delete("/v1/channels/{channelId}", s.handleDeleteChannel)
		r.Get("/v1/channels/{channelId}/posts", s.handleListPosts)
		r.Post("/v1/channels/{channelId}/posts", s.handleCreatePost)
		r.Get("/v1/posts/{postId}", s.handleGetPost)
		r.Patch("/v1/posts/{postId}", s.handleEditPost)
		r.Delete("/v1/posts/{postId}", s.handleDeletePost)
		r.Post("/v1/posts/{postId}/pin", s.handlePinPost)
		r.Post("/v1/posts/{postId}/like", s.handleLikePost)
		r.Delete("/v1/posts/{postId}/like", s.handleUnlikePost)
		r.Get("/v1/posts/{postId}/comments", s.handleListComments)
		r.Post("/v1/posts/{postId}/comments", s.handleCreateComment)
		r.Delete("/v1/comments/{commentId}", s.handleDeleteComment)

		// Reporting and blocking. A report names the content; a block names
		// the rider, so it hangs off the user rather than off a club.
		r.Post("/v1/reports", s.handleCreateReport)
		r.Post("/v1/users/{userId}/block", s.handleBlockUser)
		r.Delete("/v1/users/{userId}/block", s.handleUnblockUser)
		r.Get("/v1/blocks", s.handleListBlocks)
	})

	return r
}

// exceptWebSocket skips a middleware for upgrade requests. The request
// timeout would otherwise cancel the live-map socket 30 seconds into a ride.
func exceptWebSocket(mw func(http.Handler) http.Handler) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		wrapped := mw(next)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if websocket.IsWebSocketUpgrade(r) {
				next.ServeHTTP(w, r)
				return
			}
			wrapped.ServeHTTP(w, r)
		})
	}
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		s.Log.Info("http",
			"request_id", middleware.GetReqID(r.Context()),
			"method", r.Method,
			"path", r.URL.Path,
			"status", ww.Status(),
			"bytes", ww.BytesWritten(),
			"ms", time.Since(start).Milliseconds(),
		)
	})
}
