package httpx

import (
	"log/slog"
	"net/http"
	"net/url"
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
	"github.com/road-crew/api/internal/formation"
	"github.com/road-crew/api/internal/garage"
	"github.com/road-crew/api/internal/hazard"
	"github.com/road-crew/api/internal/history"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/media"
	"github.com/road-crew/api/internal/moderation"
	"github.com/road-crew/api/internal/partner"
	"github.com/road-crew/api/internal/push"
	"github.com/road-crew/api/internal/respect"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/safety"
	"github.com/road-crew/api/internal/schedule"
	"github.com/road-crew/api/internal/segment"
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
	// The rider's own bikes: kilometres, service, paperwork, expenses.
	Garage *garage.Service
	// What is on the road ahead, and how long anyone should believe it.
	Hazards *hazard.Service
	// The crash ladder, emergency contacts, the black box and the "watch me
	// get there" link.
	Safety *safety.Service
	// Duties, the roll call and corner marking: the group staying a group.
	Formation *formation.Service
	// Points for behaviour, badges, and the two boards that are allowed to
	// exist: kilometres and smoothness, never time.
	Respect *respect.Service
	// Named stretches of road, and how smoothly anybody went through them.
	// Never how quickly: see the head of 0016_segments.
	Segments *segment.Service
	// Tow trucks, service, gear and tyres: the businesses a stranded rider
	// can reach in one tap. Never dials anything -- see handleCallPartner.
	Partners *partner.Service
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
	// "Beni izle": the one endpoint here with no authentication, because the
	// person opening it is somebody's mother with a link in a message and no
	// account. The token in the path is the whole credential, which is why it
	// is 32 random bytes, why only its hash is stored, and why logRequests
	// redacts this path before writing a line.
	r.With(withCORS(s.WebOrigins)).
		Get("/v1/follow/{token}", s.handleFollow)
	r.With(withCORS(s.WebOrigins)).
		Options("/v1/follow/{token}", s.handleFollow)
	// The partner and club-programme forms on the website. Unauthenticated
	// because the applicant has no account -- that is what they are applying
	// for. middleware.RealIP is scoped here rather than applied globally: it
	// exists for one throttle key and trusting a forwarded header everywhere
	// buys nothing when every other route authenticates with a token.
	r.With(middleware.RealIP, withCORS(s.WebOrigins)).
		Post("/v1/applications", s.handleCreateApplication)
	r.With(withCORS(s.WebOrigins)).
		Options("/v1/applications", s.handleCreateApplication)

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
		// The handshake credential for the socket above, fetched over this
		// ordinary request so the bearer token stays in a header. See
		// ws_ticket.go.
		r.Post("/v1/rides/{id}/ws/ticket", s.handleRideWSTicket)
		r.Post("/v1/rides/{id}/sos", s.handleSOS)

		// Group integrity: who is where, who closes the door, and who is
		// holding the junction. All of it rides on the ride socket above.
		r.Post("/v1/rides/{id}/members/{userId}/duty", s.handleSetDuty)
		r.Post("/v1/rides/{id}/checkin", s.handleCheckIn)
		r.Post("/v1/rides/{id}/signal", s.handleGroupSignal)
		r.Get("/v1/rides/{id}/corner-marks", s.handleListCornerMarks)
		r.Post("/v1/rides/{id}/corner-marks", s.handleMarkCorner)
		r.Post("/v1/corner-marks/{markId}/pass", s.handlePassCorner)
		r.Post("/v1/corner-marks/{markId}/release", s.handleReleaseCorner)

		// Community. The ledger and the switches hang off the rider rather
		// than off a club: respect is earned commuting alone as much as on a
		// club ride, and the badges outlive any club they were earned in.
		r.Get("/v1/respect", s.handleGetRespect)
		r.Get("/v1/respect/events", s.handleListRespectEvents)
		r.Post("/v1/respect/prefs", s.handleSetRespectPrefs)
		// The default board: your own months. First, and on its own path,
		// because the table a rider should meet first is themselves.
		r.Get("/v1/respect/board", s.handleMyBoard)
		// Opt-in and opt-in only: riders who never tapped the switch are not
		// in the query that answers this.
		r.Get("/v1/respect/board/public", s.handlePublicBoard)
		r.Get("/v1/clubs/{id}/board", s.handleClubBoard)

		r.Get("/v1/history", s.handleListHistory)
		r.Get("/v1/history/stats", s.handleRideStats)
		r.Get("/v1/history/{id}", s.handleGetHistory)
		r.Get("/v1/history/{id}/gpx", s.handleRideGPX)
		// What this ride went through. On the history path rather than the
		// segment one because it is part of the ride summary.
		r.Get("/v1/history/{id}/segments", s.handleRideSegments)

		// Segments. The board is on the detail read with a scope, so the
		// screen that shows a road shows a table of it in one request.
		r.Post("/v1/segments", s.handleCreateSegment)
		r.Get("/v1/segments", s.handleListSegments)
		r.Get("/v1/segments/{segmentId}", s.handleGetSegment)
		r.Delete("/v1/segments/{segmentId}", s.handleDeleteSegment)

		r.Post("/v1/schedules", s.handleCreateSchedule)
		r.Get("/v1/schedules", s.handleListSchedules)
		r.Post("/v1/schedules/{id}/active", s.handleSetScheduleActive)
		r.Delete("/v1/schedules/{id}", s.handleDeleteSchedule)

		// The garage. Reminders and expenses carry their own UUID and their
		// authorisation comes from the bike behind it, so they do not hang
		// off the bike path, the same way channels do not hang off the club.
		r.Get("/v1/garage/bikes", s.handleListBikes)
		r.Post("/v1/garage/bikes", s.handleCreateBike)
		r.Get("/v1/garage/bikes/{bikeId}", s.handleGetBike)
		r.Patch("/v1/garage/bikes/{bikeId}", s.handleUpdateBike)
		r.Delete("/v1/garage/bikes/{bikeId}", s.handleDeleteBike)
		r.Post("/v1/garage/bikes/{bikeId}/active", s.handleSetActiveBike)
		r.Post("/v1/garage/bikes/{bikeId}/parking", s.handleSetBikeParking)
		r.Post("/v1/garage/bikes/{bikeId}/media", s.handleBikeMedia)
		r.Post("/v1/garage/bikes/{bikeId}/reminders", s.handleAddReminder)
		r.Post("/v1/garage/bikes/{bikeId}/expenses", s.handleAddExpense)
		r.Patch("/v1/garage/reminders/{reminderId}", s.handleUpdateReminder)
		r.Post("/v1/garage/reminders/{reminderId}/done", s.handleCompleteReminder)
		r.Delete("/v1/garage/reminders/{reminderId}", s.handleDeleteReminder)
		r.Delete("/v1/garage/expenses/{expenseId}", s.handleDeleteExpense)
		r.Post("/v1/garage/bikes/{bikeId}/fuel", s.handleSetBikeFuel)

		// The hazard map. Reading it is a box query rather than a ride, so it
		// hangs off nothing: a rider consults it commuting alone as much as on
		// a group ride, and the pins outlive every ride that reported them.
		r.Get("/v1/hazards", s.handleListHazards)
		r.Post("/v1/hazards", s.handleReportHazard)
		r.Post("/v1/hazards/{hazardId}/vote", s.handleVoteHazard)
		r.Delete("/v1/hazards/{hazardId}", s.handleDeleteHazard)

		// Telemetry and safety. The alert endpoints hang off nothing rather
		// than off a ride: a rider alone on the way to work has no ride to
		// hang an SOS on, and that is the case the ladder exists for.
		r.Get("/v1/safety/contacts", s.handleListContacts)
		r.Post("/v1/safety/contacts", s.handleAddContact)
		r.Patch("/v1/safety/contacts/{contactId}", s.handleUpdateContact)
		r.Delete("/v1/safety/contacts/{contactId}", s.handleDeleteContact)
		r.Get("/v1/safety/sos", s.handleListSOS)
		r.Post("/v1/safety/sos", s.handleRaiseSOS)
		r.Post("/v1/safety/sos/{alertId}/ack", s.handleAckSOS)
		r.Post("/v1/safety/sos/{alertId}/resolve", s.handleResolveSOS)
		r.Get("/v1/safety/black-box", s.handleListBlackBoxes)
		r.Post("/v1/safety/black-box", s.handleStoreBlackBox)
		r.Get("/v1/safety/follow", s.handleListFollows)
		// One alert, read by the volunteer who answered it. The only path in
		// this product that discloses one rider's position to another who is
		// neither on their ride nor in their club, and it discloses it to
		// exactly one person. See GetSOSAlertForViewer.
		r.Get("/v1/safety/sos/{alertId}", s.handleViewAlert)

		// "Yol Meleği": the fourth rung of the ladder, and entirely opt-in.
		// There is no background task behind any of this -- the position is
		// refreshed only when the app already had a fix for its own reasons,
		// which is the whole battery and KVKK argument. See angels.go.
		r.Get("/v1/safety/angel", s.handleGetAngel)
		r.Post("/v1/safety/angel", s.handleSetAngel)
		r.Put("/v1/safety/angel/position", s.handleRefreshAngel)

		// The follow link belongs to the ride it follows, so it hangs off
		// the ride. Revoking takes the ride rather than the link id: a rider
		// in gloves wants it to stop, not to work out which of three links
		// their brother is holding.
		r.Post("/v1/rides/{id}/follow", s.handleCreateFollow)
		r.Delete("/v1/rides/{id}/follow", s.handleRevokeFollow)
		r.Put("/v1/rides/{id}/telemetry", s.handleSetTelemetry)
		r.Get("/v1/rides/{id}/telemetry", s.handleGetTelemetry)

		// The partner network. Reading it is a box query like the hazard map,
		// so it hangs off nothing: a rider consults it stranded on a hard
		// shoulder and again planning a service on a Tuesday evening.
		r.Get("/v1/partners", s.handleListPartners)
		r.Get("/v1/partners/{partnerId}", s.handleGetPartner)
		r.Post("/v1/partners/{partnerId}/call", s.handleCallPartner)
		r.Get("/v1/partners/{partnerId}/reviews", s.handleListPartnerReviews)
		r.Post("/v1/partners/{partnerId}/reviews", s.handleReviewPartner)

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
		// The affiliate till. No second code: the invite above IS the
		// affiliate code, and the credit is paid on the join that used it.
		r.Get("/v1/clubs/{id}/credits", s.handleClubTill)
		r.Post("/v1/clubs/{id}/credits/grant", s.handleGrantPro)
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
		r.Post("/v1/clubs/{id}/ws/ticket", s.handleClubWSTicket)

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

// followPrefix is the one path whose last segment is a live credential.
const followPrefix = "/v1/follow/"

// redactTarget is the only thing about a request that ever reaches a log line.
//
// Two rules, and both are about credentials that have to travel in a URL.
//
// A follow token is the entire authentication for "beni izle", so a log
// aggregator holding one is a log aggregator that can watch somebody's
// daughter ride to Abant; its path is trimmed. Everything else is ids, which
// are meaningless without a bearer token and are worth having in a log.
//
// The query string is dropped outright -- it is never appended here, and that
// is deliberate rather than accidental. A WebSocket handshake carries its
// ticket in the query because React Native cannot give it a header (see
// ws_ticket.go), and the same is still true of the access_token an old client
// sends. Neither belongs in our own log, whatever nginx does upstream.
//
// The follow rule is a prefix match rather than a pattern list because there
// is exactly one of them and a list would be a thing to forget to add to.
func redactTarget(u *url.URL) string {
	if len(u.Path) > len(followPrefix) && u.Path[:len(followPrefix)] == followPrefix {
		return followPrefix + "…"
	}
	return u.Path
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
			"path", redactTarget(r.URL),
			"status", ww.Status(),
			"bytes", ww.BytesWritten(),
			"ms", time.Since(start).Milliseconds(),
		)
	})
}
