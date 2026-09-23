package httpx

import (
	"net/http"
	"strconv"
	"time"

	"github.com/road-crew/api/internal/domain"
)

type pushTokenRequest struct {
	Token    string `json:"token"`
	Platform string `json:"platform"`
}

func (s *Server) handleRegisterPushToken(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body pushTokenRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	if err := s.Push.Register(r.Context(), userID, body.Token, body.Platform); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "registered"})
}

func (s *Server) handleDeletePushToken(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body pushTokenRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	if err := s.Push.Unregister(r.Context(), userID, body.Token); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

type notificationResponse struct {
	ID      string  `json:"id"`
	Kind    string  `json:"kind"`
	Subject string  `json:"subject"`
	RideID  *string `json:"ride_id"`
	ClubID  *string `json:"club_id"`
	// Where the row in the bell goes when it is tapped. The garage has been
	// writing bike_id since 0011 and this response was dropping it, so every
	// "bakım zamanı" row has been a dead end; the client has always had the
	// field. Fixed here rather than in the segment code because the segment
	// rows would have had exactly the same bug.
	BikeID    *string `json:"bike_id"`
	SegmentID *string `json:"segment_id"`
	CreatedAt string  `json:"created_at"`
	Read      bool    `json:"read"`
}

// handleListNotifications returns the rider's own list, newest first, with the
// unread count so the client does not need a second call for the badge.
func (s *Server) handleListNotifications(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)

	var before *time.Time
	if raw := r.URL.Query().Get("before"); raw != "" {
		at, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid before")
			return
		}
		before = &at
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))

	items, unread, err := s.Push.List(r.Context(), userID, before, limit)
	if err != nil {
		writeDomainError(w, err)
		return
	}

	out := make([]notificationResponse, 0, len(items))
	for _, item := range items {
		row := notificationResponse{
			ID:        item.ID.String(),
			Kind:      item.Kind,
			Subject:   item.Subject,
			CreatedAt: item.CreatedAt.UTC().Format(time.RFC3339),
			Read:      item.ReadAt != nil,
		}
		if item.RideID != nil {
			id := item.RideID.String()
			row.RideID = &id
		}
		if item.ClubID != nil {
			id := item.ClubID.String()
			row.ClubID = &id
		}
		if item.BikeID != nil {
			id := item.BikeID.String()
			row.BikeID = &id
		}
		if item.SegmentID != nil {
			id := item.SegmentID.String()
			row.SegmentID = &id
		}
		out = append(out, row)
	}
	writeJSON(w, http.StatusOK, map[string]any{"notifications": out, "unread": unread})
}

func (s *Server) handleReadNotifications(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	if err := s.Push.MarkRead(r.Context(), userID); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "read"})
}
