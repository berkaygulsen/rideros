package httpx

import (
	"net/http"
	"strconv"
	"time"

	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/respect"
)

// Nothing in this file accepts a number of points. That is the whole
// authorisation model for respect: the client asks what it has and sets two
// switches about itself, and every award is decided by the server off
// something that actually happened.

type badgeResponse struct {
	Badge string    `json:"badge"`
	At    time.Time `json:"awarded_at"`
}

type respectProfileResponse struct {
	Respect int             `json:"respect"`
	Novice  bool            `json:"novice"`
	BoardIn bool            `json:"board_opt_in"`
	Badges  []badgeResponse `json:"badges"`
	// How many live events of each kind. The transparency: a score nobody can
	// account for is a score people assume is rigged.
	Counts map[string]int `json:"counts"`
	// The rules, sent with the profile rather than hard-coded in the app, so
	// a server that retunes them does not need a release to say so.
	Points map[string]int `json:"points"`
	Caps   map[string]int `json:"caps"`
	// Every badge there is, with what it costs, so the profile can show the
	// ones still to earn instead of only the ones already held.
	Rules []badgeRuleResponse `json:"rules"`
}

type badgeRuleResponse struct {
	Badge string `json:"badge"`
	Kind  string `json:"kind"`
	Count int    `json:"count"`
}

func (s *Server) handleGetRespect(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	p, err := s.Respect.Profile(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	badges := make([]badgeResponse, 0, len(p.Badges))
	for _, b := range p.Badges {
		badges = append(badges, badgeResponse{Badge: b.Badge, At: b.AwardedAt})
	}
	rules := make([]badgeRuleResponse, 0, len(domain.BadgeRules))
	for _, rule := range domain.BadgeRules {
		rules = append(rules, badgeRuleResponse{Badge: rule.Badge, Kind: rule.Kind, Count: rule.Count})
	}
	writeJSON(w, http.StatusOK, respectProfileResponse{
		Respect: p.Respect,
		Novice:  p.Novice,
		BoardIn: p.BoardIn,
		Badges:  badges,
		Counts:  p.Counts,
		Points:  domain.RespectPoints,
		Caps:    domain.RespectDailyCap,
		Rules:   rules,
	})
}

type respectEventResponse struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Points int    `json:"points"`
	// Kept out of the response on purpose: the source key names another
	// rider's alert or pin, and the ledger only has to say what and when.
	Revoked   bool      `json:"revoked"`
	CreatedAt time.Time `json:"created_at"`
}

func (s *Server) handleListRespectEvents(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	rows, err := s.Respect.Events(r.Context(), userID, limit)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]respectEventResponse, 0, len(rows))
	for _, e := range rows {
		out = append(out, respectEventResponse{
			ID:        e.ID.String(),
			Kind:      e.Kind,
			Points:    int(e.Points),
			Revoked:   e.RevokedAt != nil,
			CreatedAt: e.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": out})
}

type respectPrefsRequest struct {
	// "I am new to this." Self-declared, and nothing in the app shames it.
	Novice *bool `json:"novice"`
	// The public board. Default off, and it stays off until this says so.
	BoardOptIn *bool `json:"board_opt_in"`
}

func (s *Server) handleSetRespectPrefs(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body respectPrefsRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	u, err := s.Respect.SetPrefs(r.Context(), userID, body.Novice, body.BoardOptIn)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, userFromRow(u))
}

// --- the boards -----------------------------------------------------------

type boardEntryResponse struct {
	UserID      string  `json:"user_id"`
	Username    string  `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
	Respect     int     `json:"respect"`
	// So the app can put "yeni sürücü" beside a name and the group can leave
	// them room. Never used to rank anything.
	Novice    bool  `json:"novice"`
	DistanceM int64 `json:"distance_m"`
	DurationS int64 `json:"duration_s"`
	Rides     int   `json:"rides"`
	// Rides kept off the board for going past the ceiling. Shown rather than
	// hidden: a board that silently disagrees with a rider's own history is a
	// bug as far as the rider is concerned.
	ExcludedRides int `json:"excluded_rides"`
	// 0..100, or null when nothing that month carried a score.
	Smoothness *float64 `json:"smoothness"`
	Badges     []string `json:"badges"`
}

func boardEntries(entries []respect.Entry) []boardEntryResponse {
	out := make([]boardEntryResponse, 0, len(entries))
	for _, e := range entries {
		badges := e.Badges
		if badges == nil {
			badges = []string{}
		}
		out = append(out, boardEntryResponse{
			UserID:        e.UserID.String(),
			Username:      e.Username,
			DisplayName:   e.DisplayName,
			AvatarURL:     e.AvatarURL,
			Respect:       e.Respect,
			Novice:        e.Novice,
			DistanceM:     e.DistanceM,
			DurationS:     e.DurationS,
			Rides:         e.Rides,
			ExcludedRides: e.ExcludedRides,
			Smoothness:    e.Smoothness,
			Badges:        badges,
		})
	}
	return out
}

func (s *Server) handleClubBoard(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	clubID, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	month, err := respect.ParseMonth(r.URL.Query().Get("month"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	entries, err := s.Respect.ClubBoard(r.Context(), userID, clubID, month)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"month":   month.String(),
		"entries": boardEntries(entries),
	})
}

// handleMyBoard is the default view: the rider's own months, so that the
// first table anyone sees is a comparison with themselves rather than with
// the fastest person in the club -- of whom this product has no record.
func (s *Server) handleMyBoard(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	months, err := s.Respect.MyMonths(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]map[string]any, 0, len(months))
	for _, m := range months {
		out = append(out, map[string]any{
			"month":          m.Month,
			"distance_m":     m.DistanceM,
			"duration_s":     m.DurationS,
			"rides":          m.Rides,
			"excluded_rides": m.ExcludedRides,
			"smoothness":     m.Smoothness,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"months": out})
}

func (s *Server) handlePublicBoard(w http.ResponseWriter, r *http.Request) {
	month, err := respect.ParseMonth(r.URL.Query().Get("month"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	entries, err := s.Respect.PublicBoard(r.Context(), month, limit)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"month":   month.String(),
		"entries": boardEntries(entries),
	})
}
