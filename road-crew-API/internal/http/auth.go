package httpx

import (
	"context"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/road-crew/api/internal/auth"
)

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
		// Not every WebSocket client can attach headers to the handshake, so
		// an upgrade request carries its credential in the query instead.
		//
		// It is a ticket rather than the bearer token: single use, dead in a
		// minute, and good for one room. See ws_ticket.go for why. Checked
		// before the header so that a client which sends both -- and there is
		// no reason to -- still spends the ticket rather than leaving it live.
		if websocket.IsWebSocketUpgrade(r) {
			if ticket := r.URL.Query().Get("ticket"); ticket != "" {
				userID, scope, err := s.redeemWSTicket(r.Context(), ticket)
				if err != nil {
					writeDomainError(w, err)
					return
				}
				ctx := context.WithValue(auth.WithUserID(r.Context(), userID), ticketKey{}, scope)
				next.ServeHTTP(w, r.WithContext(ctx))
				return
			}
		}
		// ponytail: the old way in, kept only for the builds already on the
		// App Store and in TestFlight -- they put the Supabase access token
		// straight in the query string, where nginx logs it. Delete this
		// branch (and the `?access_token=` note in .docs/API.md) once 1.1 is
		// the oldest version in the wild; nothing newer sends it.
		if header == "" && websocket.IsWebSocketUpgrade(r) {
			if token := r.URL.Query().Get("access_token"); token != "" {
				header = "Bearer " + token
			}
		}
		if header == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "missing_token", "missing authorization")
			return
		}
		parts := strings.SplitN(header, " ", 2)
		if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || parts[1] == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "invalid_token", "invalid authorization")
			return
		}

		userID, err := s.Auth.Parse(parts[1])
		if err != nil {
			writeDomainError(w, err)
			return
		}

		ctx := auth.WithUserID(r.Context(), userID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func currentUser(r *http.Request) (id uuid.UUID, ok bool) {
	return auth.UserID(r.Context())
}
