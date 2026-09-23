package httpx

import (
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/hazard"
)

type hazardResponse struct {
	ID string `json:"id"`
	// One of domain.HazardKinds. The app writes the word in the rider's own
	// language and speaks it; the wire carries the tag.
	Kind    string   `json:"kind"`
	Lat     float64  `json:"lat"`
	Lng     float64  `json:"lng"`
	Heading *float64 `json:"heading"`
	// The fixed layer: a camera gantry, a black spot. It has no expiry.
	Permanent bool       `json:"permanent"`
	ExpiresAt *time.Time `json:"expires_at"`
	Confirms  int32      `json:"confirms"`
	Denials   int32      `json:"denials"`
	// This rider dropped it, so the app offers "remove" rather than "is it
	// still there?" -- nobody is asked to vouch for their own pin.
	Mine      bool      `json:"mine"`
	CreatedAt time.Time `json:"created_at"`
}

func hazardOf(row sqlcdb.Hazard, userID uuid.UUID) hazardResponse {
	return hazardResponse{
		ID:        row.ID.String(),
		Kind:      row.Kind,
		Lat:       row.Lat,
		Lng:       row.Lng,
		Heading:   row.Heading,
		Permanent: row.Permanent,
		ExpiresAt: row.ExpiresAt,
		Confirms:  row.Confirms,
		Denials:   row.Denials,
		Mine:      row.ReporterID != nil && *row.ReporterID == userID,
		CreatedAt: row.CreatedAt,
	}
}

// handleListHazards answers "what is on the road around here?".
//
// The app calls it once per box rather than once per fix: a rider crossing a
// city would otherwise make a request every three seconds for a map that
// changes every few minutes. `heading` is sent while moving and omitted while
// stopped, where everything is worth seeing.
func (s *Server) handleListHazards(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	lat, ok := queryFloat(w, r, "lat", true, 0)
	if !ok {
		return
	}
	lng, ok := queryFloat(w, r, "lng", true, 0)
	if !ok {
		return
	}
	radius, ok := queryFloat(w, r, "radius_km", false, 25)
	if !ok {
		return
	}
	var heading *float64
	if r.URL.Query().Has("heading") {
		v, ok := queryFloat(w, r, "heading", true, 0)
		if !ok {
			return
		}
		heading = &v
	}

	rows, err := s.Hazards.Nearby(r.Context(), hazard.NearbyInput{
		Lat:      lat,
		Lng:      lng,
		RadiusKM: radius,
		Heading:  heading,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]hazardResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, hazardOf(row, userID))
	}
	writeJSON(w, http.StatusOK, map[string]any{"hazards": out})
}

func (s *Server) handleReportHazard(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		Kind    string   `json:"kind"`
		Lat     float64  `json:"lat"`
		Lng     float64  `json:"lng"`
		Heading *float64 `json:"heading"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	row, err := s.Hazards.Report(r.Context(), userID, hazard.ReportInput{
		Kind:    body.Kind,
		Lat:     body.Lat,
		Lng:     body.Lng,
		Heading: body.Heading,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// 201 even when the report folded into an existing pin: from the rider's
	// side a warning was placed, which is the only thing they were told.
	writeJSON(w, http.StatusCreated, hazardOf(row, userID))
}

func (s *Server) handleVoteHazard(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "hazardId", "hazard id")
	if !ok {
		return
	}
	var body struct {
		StillThere bool `json:"still_there"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	row, err := s.Hazards.Vote(r.Context(), userID, id, body.StillThere)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, hazardOf(row, userID))
}

func (s *Server) handleDeleteHazard(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "hazardId", "hazard id")
	if !ok {
		return
	}
	if err := s.Hazards.Delete(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

// queryFloat reads a float query parameter. A missing one is either the
// caller's default or a 400, because "lat=" and "lat=0" mean very different
// things on a map and silently reading the second as the first would put
// every rider in the Gulf of Guinea.
func queryFloat(w http.ResponseWriter, r *http.Request, name string, required bool, fallback float64) (float64, bool) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		if required {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, name)
			return 0, false
		}
		return fallback, true
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, name)
		return 0, false
	}
	return v, true
}
