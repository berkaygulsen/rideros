package httpx

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/segment"
)

// Nothing in this file returns a duration, an elapsed time or a speed, and
// nothing accepts one. The schema behind it does not store them either --
// see the head of 0016_segments. A segment board is ranked on smoothness or
// it does not exist.

type segmentResponse struct {
	ID         string          `json:"id"`
	Name       string          `json:"name"`
	Visibility string          `json:"visibility"`
	ClubID     *string         `json:"club_id"`
	LengthM    int             `json:"length_m"`
	Points     json.RawMessage `json:"points"`
	Mine       bool            `json:"mine"`
	Passes     int             `json:"passes"`
	MyPasses   int             `json:"my_passes"`
	CreatedAt  time.Time       `json:"created_at"`
}

func segmentSummary(seg sqlcdb.Segment, selfID uuid.UUID) segmentResponse {
	out := segmentResponse{
		ID:         seg.ID.String(),
		Name:       seg.Name,
		Visibility: seg.Visibility,
		LengthM:    int(seg.LengthM),
		Points:     json.RawMessage(seg.Points),
		Mine:       seg.CreatorID != nil && *seg.CreatorID == selfID,
		CreatedAt:  seg.CreatedAt,
	}
	if seg.ClubID != nil {
		id := seg.ClubID.String()
		out.ClubID = &id
	}
	if len(out.Points) == 0 {
		out.Points = json.RawMessage(`[]`)
	}
	return out
}

type segmentPassResponse struct {
	ID        string    `json:"id"`
	RideID    string    `json:"ride_id"`
	Reverse   bool      `json:"reverse"`
	EnteredAt time.Time `json:"entered_at"`
	// 0..100, or null when the trace through here was too sparse to say
	// anything. Null is not nought.
	Smoothness  *int `json:"smoothness"`
	HarshEvents int  `json:"harsh_events"`
	// True when the pass went past the speed ceiling and is therefore on no
	// board. The figure itself is never sent: the rider is told the pass does
	// not count, not how fast they went, because the second is a number
	// somebody would go and try to beat.
	OverLimit bool `json:"over_limit"`
	// Part of it was ridden with no signal at all. Next to the score because
	// a rider whose tunnel pass reads oddly is owed the reason.
	HadGap bool `json:"had_gap"`
}

func segmentPass(p sqlcdb.SegmentPass) segmentPassResponse {
	out := segmentPassResponse{
		ID:          p.ID.String(),
		RideID:      p.RideID.String(),
		Reverse:     p.Reverse,
		EnteredAt:   p.EnteredAt,
		HarshEvents: int(p.HarshEvents),
		OverLimit:   p.MaxSpeedMs != nil && *p.MaxSpeedMs > domain.BoardSpeedCeilingMs,
		HadGap:      p.HadGap,
	}
	if p.Smoothness != nil {
		v := int(*p.Smoothness)
		out.Smoothness = &v
	}
	return out
}

type segmentCreateRequest struct {
	RideID string `json:"ride_id"`
	Name   string `json:"name"`
	// Indices into the route GET /v1/history/{id} returned, half open.
	From       int     `json:"from"`
	To         int     `json:"to"`
	Visibility string  `json:"visibility"`
	ClubID     *string `json:"club_id"`
}

// handleCreateSegment makes a segment out of a ride the rider was on.
//
// There is no other way in. No coordinates are accepted, no file is imported
// and no map provider is asked: a segment in this product is a piece of road
// somebody has actually ridden, which is both the only honest source and the
// only one that cannot be used to plant a "segment" down a motorway slip road.
func (s *Server) handleCreateSegment(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body segmentCreateRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	rideID, err := uuid.Parse(body.RideID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "ride_id")
		return
	}
	in := segment.CreateInput{
		RideID:     rideID,
		Name:       body.Name,
		From:       body.From,
		To:         body.To,
		Visibility: body.Visibility,
	}
	if body.ClubID != nil {
		clubID, err := uuid.Parse(*body.ClubID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "club_id")
			return
		}
		in.ClubID = &clubID
	}
	seg, err := s.Segments.Create(r.Context(), userID, in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, segmentSummary(seg, userID))
}

func (s *Server) handleListSegments(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rows, err := s.Segments.List(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]segmentResponse, 0, len(rows))
	for _, row := range rows {
		item := segmentSummary(row.Segment, userID)
		item.Passes = row.Passes
		item.MyPasses = row.MyPasses
		// The list does not carry geometry: a hundred segments of a thousand
		// nodes each is a megabyte nobody scrolls. The detail read has it.
		item.Points = json.RawMessage(`[]`)
		out = append(out, item)
	}
	writeJSON(w, http.StatusOK, map[string]any{"segments": out})
}

func (s *Server) handleDeleteSegment(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	segmentID, ok := parseUUIDParam(w, r, "segmentId", "segment id")
	if !ok {
		return
	}
	if err := s.Segments.Delete(r.Context(), userID, segmentID); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "deleted"})
}

type segmentEntryResponse struct {
	UserID      string  `json:"user_id"`
	Username    string  `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
	Novice      bool    `json:"novice"`
	Best        *int    `json:"best"`
	Passes      int     `json:"passes"`
	// Passes kept off the board for going past the ceiling. Counted rather
	// than hidden, the same as the monthly board.
	ExcludedPasses int `json:"excluded_passes"`
}

// handleGetSegment is the segment and one of its three boards.
//
// The default scope is "me", which is the rule the whole phase turns on: the
// first table a rider sees is their own passes, the club is second, and the
// public one is off until they opt in to it on the profile screen.
func (s *Server) handleGetSegment(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	segmentID, ok := parseUUIDParam(w, r, "segmentId", "segment id")
	if !ok {
		return
	}
	scope := r.URL.Query().Get("scope")
	reverse := r.URL.Query().Get("reverse") == "1"

	board, err := s.Segments.Boards(r.Context(), userID, segmentID, scope, reverse)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	mine := make([]segmentPassResponse, 0, len(board.Mine))
	for _, p := range board.Mine {
		mine = append(mine, segmentPass(p))
	}
	entries := make([]segmentEntryResponse, 0, len(board.Entries))
	for _, e := range board.Entries {
		entries = append(entries, segmentEntryResponse{
			UserID:         e.UserID.String(),
			Username:       e.Username,
			DisplayName:    e.DisplayName,
			AvatarURL:      e.AvatarURL,
			Novice:         e.Novice,
			Best:           e.Best,
			Passes:         e.Passes,
			ExcludedPasses: e.ExcludedPasses,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"segment": segmentSummary(board.Segment, userID),
		"scope":   board.Scope,
		"reverse": board.Reverse,
		"mine":    mine,
		"entries": entries,
	})
}

type ridePassResponse struct {
	segmentPassResponse
	SegmentID   string `json:"segment_id"`
	SegmentName string `json:"segment_name"`
	LengthM     int    `json:"length_m"`
	// What the rider had done here before this pass, or null when this was
	// the first time. The summary screen compares them itself so that
	// "kendi rekorun" is one fact rather than two requests.
	PreviousBest *int `json:"previous_best"`
}

// handleRideSegments is the ride summary's "what did I go through".
func (s *Server) handleRideSegments(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	rows, err := s.Segments.RidePasses(r.Context(), userID, rideID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]ridePassResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, ridePassResponse{
			segmentPassResponse: segmentPass(row.Pass),
			SegmentID:           row.Pass.SegmentID.String(),
			SegmentName:         row.Name,
			LengthM:             row.LengthM,
			PreviousBest:        row.PreviousBest,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"passes": out})
}
