package httpx

import (
	"net/http"
	"time"

	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/user"
)

type userResponse struct {
	ID          string  `json:"id"`
	Username    string  `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
	Locale      string  `json:"locale"`
	UnitSystem  string  `json:"unit_system"`
	// "free" or "pro". The app reads this to decide what to offer, never to
	// decide what to allow: the server is the only thing that enforces it.
	Plan      string    `json:"plan"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type userPayload struct {
	Username    *string `json:"username"`
	DisplayName *string `json:"display_name"`
	// Optional: an explicit null clears the avatar.
	AvatarURL  domain.Optional[string] `json:"avatar_url"`
	Locale     *string                 `json:"locale"`
	UnitSystem *string                 `json:"unit_system"`
}

func userFromRow(u sqlcdb.User) userResponse {
	return userResponse{
		ID:          u.ID.String(),
		Username:    u.Username,
		DisplayName: u.DisplayName,
		AvatarURL:   u.AvatarUrl,
		Locale:      u.Locale,
		UnitSystem:  u.UnitSystem,
		Plan:        u.Plan,
		CreatedAt:   u.CreatedAt,
		UpdatedAt:   u.UpdatedAt,
	}
}

func (s *Server) handleGetMe(w http.ResponseWriter, r *http.Request) {
	id, _ := currentUser(r)
	u, err := s.Users.Get(r.Context(), id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, userFromRow(u))
}

func (s *Server) handleUpsertMe(w http.ResponseWriter, r *http.Request) {
	id, _ := currentUser(r)
	var body userPayload
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	u, err := s.Users.Upsert(r.Context(), id, user.UpsertInput{
		Username:    body.Username,
		DisplayName: body.DisplayName,
		AvatarURL:   body.AvatarURL,
		Locale:      body.Locale,
		UnitSystem:  body.UnitSystem,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, userFromRow(u))
}

// handleDeleteMe removes the account. Apple requires in-app deletion for any
// app that lets people create an account (guideline 5.1.1(v)).
func (s *Server) handleDeleteMe(w http.ResponseWriter, r *http.Request) {
	id, _ := currentUser(r)
	if err := s.Accounts.Delete(r.Context(), id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (s *Server) handlePatchMe(w http.ResponseWriter, r *http.Request) {
	id, _ := currentUser(r)
	var body userPayload
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	u, err := s.Users.Update(r.Context(), id, user.UpsertInput{
		Username:    body.Username,
		DisplayName: body.DisplayName,
		AvatarURL:   body.AvatarURL,
		Locale:      body.Locale,
		UnitSystem:  body.UnitSystem,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, userFromRow(u))
}
