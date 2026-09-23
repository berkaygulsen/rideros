package httpx

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/ride"
)

type createRideRequest struct {
	Title      string     `json:"title"`
	Visibility string     `json:"visibility"`
	StartsAt   *time.Time `json:"starts_at"`
	EndsAt     *time.Time `json:"ends_at"`
}

type updateRideRequest struct {
	Title      *string `json:"title"`
	Visibility *string `json:"visibility"`
	// Optional: absent keeps the value, null clears it.
	StartsAt domain.Optional[time.Time] `json:"starts_at"`
	EndsAt   domain.Optional[time.Time] `json:"ends_at"`
	LeaderID *string                    `json:"leader_id"`
}

type joinRideRequest struct {
	Code        string `json:"code"`
	InviteToken string `json:"invite_token"`
}

type memberResponse struct {
	UserID      string     `json:"user_id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	AvatarURL   *string    `json:"avatar_url"`
	Role        string     `json:"role"`
	Status      string     `json:"status"`
	JoinedAt    *time.Time `json:"joined_at"`
	// Where this rider sits in the formation: lead, sweep, marker, or
	// nothing, which is nearly everyone. See domain.Duty*.
	Duty *string `json:"duty"`
	// The roll call. Null for a rider who has not said they are here; the
	// coordinates are null again for one who said so without sharing where
	// from, which is a check-in with no ETA rather than no check-in.
	CheckedInAt *time.Time `json:"checked_in_at"`
	CheckinLat  *float64   `json:"checkin_lat"`
	CheckinLng  *float64   `json:"checkin_lng"`
	// Whether this rider has marked themselves new. The group screen turns
	// it into "leave some room", addressed at everyone else.
	Novice bool `json:"novice"`
}

func memberResponses(members []sqlcdb.ListRideMembersRow) []memberResponse {
	out := make([]memberResponse, 0, len(members))
	for _, m := range members {
		out = append(out, memberResponse{
			UserID:      m.UserID.String(),
			Username:    m.Username,
			DisplayName: m.DisplayName,
			AvatarURL:   m.AvatarUrl,
			Role:        m.Role,
			Status:      m.Status,
			JoinedAt:    m.JoinedAt,
			Duty:        m.Duty,
			CheckedInAt: m.CheckedInAt,
			CheckinLat:  m.CheckinLat,
			CheckinLng:  m.CheckinLng,
			Novice:      m.Novice,
		})
	}
	return out
}

type rideResponse struct {
	ID         string           `json:"id"`
	Code       string           `json:"code"`
	OwnerID    string           `json:"owner_id"`
	Title      string           `json:"title"`
	Visibility string           `json:"visibility"`
	Status     string           `json:"status"`
	StartsAt   *time.Time       `json:"starts_at"`
	EndsAt     *time.Time       `json:"ends_at"`
	StartedAt  *time.Time       `json:"started_at"`
	EndedAt    *time.Time       `json:"ended_at"`
	CreatedAt  time.Time        `json:"created_at"`
	Members    []memberResponse `json:"members,omitempty"`
	// How many riders this ride may hold; the owner's plan sets it.
	Capacity int `json:"capacity,omitempty"`
}

func rideSummary(r sqlcdb.Ride) rideResponse {
	return rideResponse{
		ID:         r.ID.String(),
		Code:       r.Code,
		OwnerID:    r.OwnerID.String(),
		Title:      r.Title,
		Visibility: r.Visibility,
		Status:     r.Status,
		StartsAt:   r.StartsAt,
		EndsAt:     r.EndsAt,
		StartedAt:  r.StartedAt,
		EndedAt:    r.EndedAt,
		CreatedAt:  r.CreatedAt,
	}
}

func rideDetail(d ride.Detail) rideResponse {
	resp := rideSummary(d.Ride)
	resp.Capacity = d.Capacity
	resp.Members = memberResponses(d.Members)
	return resp
}

func parseRideID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid ride id")
		return uuid.Nil, false
	}
	return id, true
}

func (s *Server) handleCreateRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body createRideRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	d, err := s.Rides.Create(r.Context(), userID, ride.CreateInput{
		Title:      body.Title,
		Visibility: body.Visibility,
		StartsAt:   body.StartsAt,
		EndsAt:     body.EndsAt,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, rideDetail(d))
}

func (s *Server) handleListRides(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var status *string
	if v := r.URL.Query().Get("status"); v != "" {
		status = &v
	}
	rides, err := s.Rides.List(r.Context(), userID, status)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]rideResponse, 0, len(rides))
	for _, item := range rides {
		out = append(out, rideSummary(item))
	}
	writeJSON(w, http.StatusOK, map[string]any{"rides": out})
}

func (s *Server) handleGetRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	d, err := s.Rides.Get(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleUpdateRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body updateRideRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	in := ride.UpdateInput{
		Title:      body.Title,
		Visibility: body.Visibility,
		StartsAt:   body.StartsAt,
		EndsAt:     body.EndsAt,
	}
	if body.LeaderID != nil {
		leader, err := uuid.Parse(*body.LeaderID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid leader_id")
			return
		}
		in.LeaderID = &leader
	}
	d, err := s.Rides.Update(r.Context(), userID, id, in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleJoinRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body joinRideRequest
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	d, err := s.Rides.Join(r.Context(), userID, id, ride.JoinInput{
		Code:        body.Code,
		InviteToken: body.InviteToken,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleLeaveRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	if err := s.Rides.Leave(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "left"})
}

func (s *Server) handleStartRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	d, err := s.Rides.Start(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleEndRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	d, err := s.Rides.End(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleCancelRide(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	d, err := s.Rides.Cancel(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

type memberTargetRequest struct {
	UserID string `json:"user_id"`
}

func (b memberTargetRequest) parse(w http.ResponseWriter) (uuid.UUID, bool) {
	id, err := uuid.Parse(b.UserID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid user_id")
		return uuid.Nil, false
	}
	return id, true
}

func (s *Server) handleKickMember(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	target, err := uuid.Parse(chi.URLParam(r, "userId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid user id")
		return
	}
	d, err := s.Rides.Kick(r.Context(), userID, id, target)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleTransferOwner(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body memberTargetRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	target, ok := body.parse(w)
	if !ok {
		return
	}
	d, err := s.Rides.TransferOwner(r.Context(), userID, id, target)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rideDetail(d))
}

func (s *Server) handleRotateInvite(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	inv, err := s.Rides.RotateInvite(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"code":         inv.Code,
		"invite_token": inv.InviteToken,
		"link":         inv.Link,
	})
}

func (s *Server) handleRideInvite(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	inv, err := s.Rides.Invite(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"code":         inv.Code,
		"invite_token": inv.InviteToken,
		"link":         inv.Link,
	})
}

func (s *Server) handleJoinPreview(w http.ResponseWriter, r *http.Request) {
	code := chi.URLParam(r, "code")
	p, err := s.Rides.PreviewByCode(r.Context(), code)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	var startsAt *string
	if p.StartsAt != nil {
		at := p.StartsAt.UTC().Format(time.RFC3339)
		startsAt = &at
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":           p.ID.String(),
		"code":         p.Code,
		"title":        p.Title,
		"visibility":   p.Visibility,
		"status":       p.Status,
		"member_count": p.MemberCount,
		"owner_name":   p.OwnerName,
		"starts_at":    startsAt,
		"capacity":     p.Capacity,
	})
}

func (s *Server) handleVoiceToken(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseRideID(w, r)
	if !ok {
		return
	}
	tok, err := s.Rides.VoiceToken(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":      tok.JWT,
		"url":        tok.URL,
		"room":       tok.Room,
		"expires_at": tok.ExpiresAt.UTC().Format(time.RFC3339),
	})
}
