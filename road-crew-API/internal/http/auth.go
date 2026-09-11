package httpx

import (
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/auth"
)

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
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
