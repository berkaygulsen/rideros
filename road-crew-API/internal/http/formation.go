package httpx

import (
	"net/http"
	"time"

	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/formation"
)

type setDutyRequest struct {
	// Optional: absent or null takes the duty away.
	Duty domain.Optional[string] `json:"duty"`
}

func (s *Server) handleSetDuty(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	targetID, ok := parseUUIDParam(w, r, "userId", "user id")
	if !ok {
		return
	}
	var body setDutyRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	members, err := s.Formation.SetDuty(r.Context(), userID, rideID, targetID, body.Duty.Value)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": memberResponses(members)})
}

type checkInRequest struct {
	Lat *float64 `json:"lat"`
	Lng *float64 `json:"lng"`
}

func (s *Server) handleCheckIn(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body checkInRequest
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	members, err := s.Formation.CheckIn(r.Context(), userID, rideID, body.Lat, body.Lng)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": memberResponses(members)})
}

type signalRequest struct {
	Kind string `json:"kind"`
}

func (s *Server) handleGroupSignal(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body signalRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	if err := s.Formation.Signal(r.Context(), userID, rideID, body.Kind); err != nil {
		writeDomainError(w, err)
		return
	}
	// Nothing is stored, so there is nothing to return. The signal itself
	// reaches the sender back over their own ride socket, like every other
	// event, which is what makes the button feel like it worked.
	writeJSON(w, http.StatusAccepted, map[string]string{"status": "sent"})
}

type cornerMarkResponse struct {
	ID       string   `json:"id"`
	RideID   string   `json:"ride_id"`
	MarkerID string   `json:"marker_id"`
	Lat      float64  `json:"lat"`
	Lng      float64  `json:"lng"`
	Passed   []string `json:"passed"`
	Expected int      `json:"expected"`
	// The one figure the marker is waiting on.
	SweepPassed bool       `json:"sweep_passed"`
	HasSweep    bool       `json:"has_sweep"`
	ReleasedAt  *time.Time `json:"released_at"`
	ReleasedBy  *string    `json:"released_by"`
	CreatedAt   time.Time  `json:"created_at"`
}

func cornerMark(m formation.Mark) cornerMarkResponse {
	passed := make([]string, 0, len(m.Passed))
	for _, id := range m.Passed {
		passed = append(passed, id.String())
	}
	return cornerMarkResponse{
		ID:          m.ID.String(),
		RideID:      m.RideID.String(),
		MarkerID:    m.MarkerID.String(),
		Lat:         m.Lat,
		Lng:         m.Lng,
		Passed:      passed,
		Expected:    m.Expected,
		SweepPassed: m.SweepPassed,
		HasSweep:    m.HasSweep,
		ReleasedAt:  m.ReleasedAt,
		ReleasedBy:  m.ReleasedBy,
		CreatedAt:   m.CreatedAt,
	}
}

type markCornerRequest struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

func (s *Server) handleMarkCorner(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body markCornerRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	mark, err := s.Formation.MarkCorner(r.Context(), userID, rideID, body.Lat, body.Lng)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, cornerMark(mark))
}

func (s *Server) handleListCornerMarks(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	marks, err := s.Formation.OpenMarks(r.Context(), userID, rideID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]cornerMarkResponse, 0, len(marks))
	for _, m := range marks {
		out = append(out, cornerMark(m))
	}
	writeJSON(w, http.StatusOK, map[string]any{"marks": out})
}

func (s *Server) handlePassCorner(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	markID, ok := parseUUIDParam(w, r, "markId", "corner mark id")
	if !ok {
		return
	}
	mark, err := s.Formation.PassCorner(r.Context(), userID, markID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cornerMark(mark))
}

func (s *Server) handleReleaseCorner(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	markID, ok := parseUUIDParam(w, r, "markId", "corner mark id")
	if !ok {
		return
	}
	mark, err := s.Formation.ReleaseCorner(r.Context(), userID, markID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cornerMark(mark))
}
