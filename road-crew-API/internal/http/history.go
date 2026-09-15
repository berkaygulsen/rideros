package httpx

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/location"
)

type historyItemResponse struct {
	rideResponse
	DistanceM int `json:"distance_m"`
	DurationS int `json:"duration_s"`
}

type historySessionResponse struct {
	UserID      string     `json:"user_id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	AvatarURL   *string    `json:"avatar_url"`
	StartedAt   time.Time  `json:"started_at"`
	EndedAt     *time.Time `json:"ended_at"`
	DistanceM   int        `json:"distance_m"`
	DurationS   int        `json:"duration_s"`
}

type historyEventResponse struct {
	ID          string          `json:"id"`
	UserID      *string         `json:"user_id"`
	DisplayName *string         `json:"display_name"`
	Type        string          `json:"type"`
	Lat         *float64        `json:"lat"`
	Lng         *float64        `json:"lng"`
	Payload     json.RawMessage `json:"payload"`
	CreatedAt   time.Time       `json:"created_at"`
}

func (s *Server) handleListHistory(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	limit := queryInt(r, "limit", 0)
	offset := queryInt(r, "offset", 0)

	items, err := s.History.List(r.Context(), userID, limit, offset)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]historyItemResponse, 0, len(items))
	for _, item := range items {
		out = append(out, historyItemResponse{
			rideResponse: rideSummary(item.Ride),
			DistanceM:    item.DistanceM,
			DurationS:    item.DurationS,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"rides": out})
}

func (s *Server) handleGetHistory(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	detail, err := s.History.Get(r.Context(), userID, rideID)
	if err != nil {
		writeDomainError(w, err)
		return
	}

	sessions := make([]historySessionResponse, 0, len(detail.Sessions))
	for _, row := range detail.Sessions {
		sessions = append(sessions, historySessionResponse{
			UserID:      row.UserID.String(),
			Username:    row.Username,
			DisplayName: row.DisplayName,
			AvatarURL:   row.AvatarUrl,
			StartedAt:   row.StartedAt,
			EndedAt:     row.EndedAt,
			DistanceM:   int(row.DistanceM),
			DurationS:   int(row.DurationS),
		})
	}
	// A ride nobody reported a position on has a nil route, and a nil slice
	// marshals to null. Every client then has to guard a field that is only
	// ever a list; send the empty list instead.
	route := detail.Route
	if route == nil {
		route = []location.TrackPoint{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ride":       rideSummary(detail.Ride),
		"distance_m": detail.DistanceM,
		"sessions":   sessions,
		"events":     historyEvents(detail.Events),
		"route":      route,
	})
}

func historyEvents(rows []sqlcdb.ListRideEventsRow) []historyEventResponse {
	out := make([]historyEventResponse, 0, len(rows))
	for _, row := range rows {
		item := historyEventResponse{
			ID:          row.ID.String(),
			DisplayName: row.DisplayName,
			Type:        row.Type,
			Lat:         row.Lat,
			Lng:         row.Lng,
			Payload:     json.RawMessage(row.Payload),
			CreatedAt:   row.CreatedAt,
		}
		if row.UserID != nil {
			id := row.UserID.String()
			item.UserID = &id
		}
		if len(item.Payload) == 0 {
			item.Payload = json.RawMessage(`{}`)
		}
		out = append(out, item)
	}
	return out
}

func queryInt(r *http.Request, name string, fallback int) int {
	v, err := strconv.Atoi(r.URL.Query().Get(name))
	if err != nil {
		return fallback
	}
	return v
}
