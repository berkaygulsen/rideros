package httpx

import (
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/schedule"
)

// --- statistics and export ---

func (s *Server) handleRideStats(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	stats, err := s.History.Stats(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"rides":      stats.Rides,
		"distance_m": stats.DistanceM,
		"duration_s": stats.DurationS,
		"longest_m":  stats.LongestM,
		"longest_s":  stats.LongestS,
	})
}

func (s *Server) handleRideGPX(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	body, name, err := s.History.GPX(r.Context(), userID, rideID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/gpx+xml")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", name))
	// The ride title reaches this body, so make sure no browser can decide to
	// treat the download as HTML. It is escaped on the way in as well.
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	// nolint:gosec // G705: the only user text here goes through xml.EscapeText,
	// and this is an attachment served as application/gpx+xml with nosniff.
	_, _ = io.WriteString(w, body)
}

// --- recurring rides ---

type scheduleResponse struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Visibility  string    `json:"visibility"`
	Weekday     int       `json:"weekday"`
	MinuteOfDay int       `json:"minute_of_day"`
	Timezone    string    `json:"timezone"`
	Active      bool      `json:"active"`
	NextStartAt time.Time `json:"next_start_at"`
	ClubID      *string   `json:"club_id"`
	ChannelID   *string   `json:"channel_id"`
}

func scheduleFromRow(row sqlcdb.RideSchedule) scheduleResponse {
	out := scheduleResponse{
		ID:          row.ID.String(),
		Title:       row.Title,
		Visibility:  row.Visibility,
		Weekday:     int(row.Weekday),
		MinuteOfDay: int(row.MinuteOfDay),
		Timezone:    row.Timezone,
		Active:      row.Active,
		NextStartAt: row.NextStartAt,
	}
	if row.ClubID != nil {
		id := row.ClubID.String()
		out.ClubID = &id
	}
	if row.ChannelID != nil {
		id := row.ChannelID.String()
		out.ChannelID = &id
	}
	return out
}

type createScheduleRequest struct {
	Title       string  `json:"title"`
	Visibility  string  `json:"visibility"`
	Weekday     int     `json:"weekday"`
	MinuteOfDay int     `json:"minute_of_day"`
	Timezone    string  `json:"timezone"`
	ClubID      *string `json:"club_id"`
	ChannelID   *string `json:"channel_id"`
}

func (s *Server) handleCreateSchedule(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body createScheduleRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	in := schedule.CreateInput{
		Title:       body.Title,
		Visibility:  body.Visibility,
		Weekday:     body.Weekday,
		MinuteOfDay: body.MinuteOfDay,
		Timezone:    body.Timezone,
	}
	var err error
	if in.ClubID, err = optionalUUID(body.ClubID); err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid club_id")
		return
	}
	if in.ChannelID, err = optionalUUID(body.ChannelID); err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "invalid channel_id")
		return
	}

	row, err := s.Schedules.Create(r.Context(), userID, in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, scheduleFromRow(row))
}

func (s *Server) handleListSchedules(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rows, err := s.Schedules.List(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]scheduleResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, scheduleFromRow(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"schedules": out})
}

type activeRequest struct {
	Active bool `json:"active"`
}

func (s *Server) handleSetScheduleActive(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "schedule id")
	if !ok {
		return
	}
	var body activeRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	row, err := s.Schedules.SetActive(r.Context(), userID, id, body.Active)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, scheduleFromRow(row))
}

func (s *Server) handleDeleteSchedule(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "id", "schedule id")
	if !ok {
		return
	}
	if err := s.Schedules.Delete(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func optionalUUID(v *string) (*uuid.UUID, error) {
	if v == nil || *v == "" {
		return nil, nil
	}
	parsed, err := uuid.Parse(*v)
	if err != nil {
		return nil, err
	}
	return &parsed, nil
}

// --- billing ---

func (s *Server) handleBillingSync(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	if s.Billing == nil {
		// Nothing to sync against; the plan is whatever was granted by hand.
		writeJSON(w, http.StatusOK, map[string]any{"pro": false, "configured": false})
		return
	}
	state, err := s.Billing.Sync(r.Context(), userID)
	if err != nil {
		s.Log.ErrorContext(r.Context(), "billing sync", "user_id", userID, "err", err)
		writeError(w, http.StatusBadGateway, "upstream", "billing_unavailable", "could not reach the store")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"pro":        state.Pro,
		"expires_at": state.ExpiresAt,
		"configured": true,
	})
}

func (s *Server) handleBillingWebhook(w http.ResponseWriter, r *http.Request) {
	if s.Billing == nil {
		writeError(w, http.StatusNotFound, "not_found", "", "billing is not configured")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidJSON, "body too large")
		return
	}
	if err := s.Billing.Webhook(r.Context(), r.Header.Get("Authorization"), body); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
