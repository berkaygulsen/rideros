package httpx

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/safety"
)

// --- emergency contacts ---------------------------------------------------

type contactResponse struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Phone    string `json:"phone"`
	Relation string `json:"relation"`
	// True when this contact also has an account here, which is the
	// difference between the last rung of the ladder being a push and being
	// a phone call the rider's own handset has to place.
	Reachable bool      `json:"reachable"`
	Position  int32     `json:"position"`
	CreatedAt time.Time `json:"created_at"`
}

// These rows only ever go back to the rider who wrote them. No endpoint
// anywhere returns another rider's contacts, and an SOS tells the group that
// a contact was reached, never who or on what number.
func contactOf(row sqlcdb.EmergencyContact) contactResponse {
	return contactResponse{
		ID:        row.ID.String(),
		Name:      row.Name,
		Phone:     row.Phone,
		Relation:  row.Relation,
		Reachable: row.ContactID != nil,
		Position:  row.Position,
		CreatedAt: row.CreatedAt,
	}
}

func (s *Server) handleListContacts(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rows, err := s.Safety.ListContacts(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]contactResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, contactOf(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"contacts": out,
		"max":      domain.MaxEmergencyContacts,
	})
}

func (s *Server) handleAddContact(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		Name      string  `json:"name"`
		Phone     string  `json:"phone"`
		Relation  string  `json:"relation"`
		ContactID *string `json:"contact_id"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	in := safety.ContactInput{Name: body.Name, Phone: body.Phone, Relation: body.Relation}
	if body.ContactID != nil {
		id, err := uuid.Parse(*body.ContactID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "contact_id")
			return
		}
		in.ContactID = &id
	}
	row, err := s.Safety.AddContact(r.Context(), userID, in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, contactOf(row))
}

func (s *Server) handleUpdateContact(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "contactId", "contact id")
	if !ok {
		return
	}
	var body struct {
		Name     *string `json:"name"`
		Phone    *string `json:"phone"`
		Relation *string `json:"relation"`
		Position *int32  `json:"position"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	row, err := s.Safety.UpdateContact(r.Context(), userID, id, safety.ContactPatch{
		Name:     body.Name,
		Phone:    body.Phone,
		Relation: body.Relation,
		Position: body.Position,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, contactOf(row))
}

func (s *Server) handleDeleteContact(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "contactId", "contact id")
	if !ok {
		return
	}
	if err := s.Safety.DeleteContact(r.Context(), userID, id); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

// --- the ladder -----------------------------------------------------------

type alertResponse struct {
	ID     string   `json:"id"`
	UserID string   `json:"user_id"`
	RideID *string  `json:"ride_id"`
	Source string   `json:"source"`
	Lat    *float64 `json:"lat"`
	Lng    *float64 `json:"lng"`
	Note   string   `json:"note"`
	// 0 group, 1 club, 2 emergency contacts, 3 finished.
	Stage int32 `json:"stage"`
	// When the next rung goes out. Null once the ladder has stopped, for any
	// of the three reasons it can.
	NextAt     *time.Time `json:"next_at"`
	AckedAt    *time.Time `json:"acked_at"`
	AckedBy    *string    `json:"acked_by"`
	ResolvedAt *time.Time `json:"resolved_at"`
	CreatedAt  time.Time  `json:"created_at"`
	// How long each rung lasts, so the app can draw the countdown without
	// hard-coding a number this server owns.
	StageSeconds int `json:"stage_seconds"`
}

func alertOf(row sqlcdb.SosAlert) alertResponse {
	out := alertResponse{
		ID:           row.ID.String(),
		UserID:       row.UserID.String(),
		Source:       row.Source,
		Lat:          row.Lat,
		Lng:          row.Lng,
		Note:         row.Note,
		Stage:        row.Stage,
		NextAt:       row.NextAt,
		AckedAt:      row.AckedAt,
		ResolvedAt:   row.ResolvedAt,
		CreatedAt:    row.CreatedAt,
		StageSeconds: int(domain.SOSStageInterval / time.Second),
	}
	if row.RideID != nil {
		id := row.RideID.String()
		out.RideID = &id
	}
	if row.AckedBy != nil {
		id := row.AckedBy.String()
		out.AckedBy = &id
	}
	return out
}

// handleRaiseSOS opens an alert that climbs.
//
// Separate from POST /v1/rides/{id}/sos, which stays as it was: that one is a
// rider on a ride telling the people on it. This one works with no ride at
// all, which is the case the feature exists for -- a rider alone on a
// mountain road has nobody on their ride to tell.
func (s *Server) handleRaiseSOS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		RideID *string  `json:"ride_id"`
		Source string   `json:"source"`
		Lat    *float64 `json:"lat"`
		Lng    *float64 `json:"lng"`
		Note   string   `json:"note"`
		// The minute before it went quiet, sent with the alert rather than
		// after it: a phone that is about to be underneath a motorcycle gets
		// one request, not two.
		BlackBox json.RawMessage `json:"black_box"`
	}
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	in := safety.RaiseInput{
		Source:   body.Source,
		Lat:      body.Lat,
		Lng:      body.Lng,
		Note:     body.Note,
		BlackBox: body.BlackBox,
	}
	if body.RideID != nil {
		id, err := uuid.Parse(*body.RideID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "ride_id")
			return
		}
		in.RideID = &id
	}
	row, err := s.Safety.Raise(r.Context(), userID, in)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, alertOf(row))
}

func (s *Server) handleAckSOS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "alertId", "alert id")
	if !ok {
		return
	}
	row, err := s.Safety.Ack(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, alertOf(row))
}

func (s *Server) handleResolveSOS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "alertId", "alert id")
	if !ok {
		return
	}
	row, err := s.Safety.Resolve(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, alertOf(row))
}

func (s *Server) handleListSOS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rows, err := s.Safety.Recent(r.Context(), userID, int32(queryInt(r, "limit", 20)))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]alertResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, alertOf(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"alerts": out})
}

// --- black box ------------------------------------------------------------

type blackBoxResponse struct {
	ID        string          `json:"id"`
	AlertID   *string         `json:"alert_id"`
	RideID    *string         `json:"ride_id"`
	Samples   json.RawMessage `json:"samples"`
	CreatedAt time.Time       `json:"created_at"`
}

func blackBoxOf(row sqlcdb.BlackBox) blackBoxResponse {
	out := blackBoxResponse{
		ID:        row.ID.String(),
		Samples:   row.Samples,
		CreatedAt: row.CreatedAt,
	}
	if row.AlertID != nil {
		id := row.AlertID.String()
		out.AlertID = &id
	}
	if row.RideID != nil {
		id := row.RideID.String()
		out.RideID = &id
	}
	return out
}

// handleStoreBlackBox takes a recording on its own, for the rider who pressed
// SOS by hand and wants the minute kept, or whose upload failed with the
// alert and is being retried.
func (s *Server) handleStoreBlackBox(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		AlertID *string         `json:"alert_id"`
		RideID  *string         `json:"ride_id"`
		Samples json.RawMessage `json:"samples"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	var alertID, rideID *uuid.UUID
	if body.AlertID != nil {
		id, err := uuid.Parse(*body.AlertID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "alert_id")
			return
		}
		alertID = &id
	}
	if body.RideID != nil {
		id, err := uuid.Parse(*body.RideID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "ride_id")
			return
		}
		rideID = &id
	}
	row, err := s.Safety.StoreBlackBox(r.Context(), userID, alertID, rideID, body.Samples)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, blackBoxOf(row))
}

// handleListBlackBoxes is a rider reading their own recordings, which is the
// only way any of them is ever read. The app turns one into the JSON or CSV
// a rider hands to an insurer.
func (s *Server) handleListBlackBoxes(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var rideID *uuid.UUID
	if raw := r.URL.Query().Get("ride_id"); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid", domain.ReasonInvalidField, "ride_id")
			return
		}
		rideID = &id
	}
	rows, err := s.Safety.ListBlackBoxes(r.Context(), userID, rideID, int32(queryInt(r, "limit", 20)))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]blackBoxResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, blackBoxOf(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"recordings": out})
}

// --- follow links ---------------------------------------------------------

// handleCreateFollow mints a "watch me get there" link.
//
// The token comes back exactly once, in this response. The database holds
// only its SHA-256, so nothing -- not this server, not a support engineer,
// not somebody with a copy of the table -- can produce it again.
func (s *Server) handleCreateFollow(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	// Only a rider on the ride may share it, and only while it is theirs to
	// share. AssertLiveMember is the same check the location endpoints use.
	if err := s.Rides.AssertLiveMember(r.Context(), userID, rideID); err != nil {
		writeDomainError(w, err)
		return
	}
	var body struct {
		TTLSeconds int `json:"ttl_s"`
	}
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	link, err := s.Safety.CreateFollow(r.Context(), userID, rideID, time.Duration(body.TTLSeconds)*time.Second)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":         link.ID.String(),
		"url":        link.URL,
		"expires_at": link.ExpiresAt,
	})
}

func (s *Server) handleRevokeFollow(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	if err := s.Safety.RevokeFollow(r.Context(), userID, rideID); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "revoked"})
}

func (s *Server) handleListFollows(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rows, err := s.Safety.ListFollows(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// The token is not here and cannot be: only its hash was ever stored.
	// A rider who lost the link revokes it and makes another.
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		out = append(out, map[string]any{
			"id":         row.ID.String(),
			"ride_id":    row.RideID.String(),
			"expires_at": row.ExpiresAt,
			"created_at": row.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"links": out})
}

// handleFollow is the one endpoint in this API with no authentication, and
// the token in its path is the entire credential.
//
// Three things follow from that, and all three are load-bearing:
//
//   - the path is redacted before it reaches a log line (see logRequests), so
//     a live credential never ends up in a log aggregator;
//   - X-Robots-Tag keeps the response itself out of an index, in case a
//     crawler is handed the URL by a chat client that prefetches links;
//   - nothing is returned once the ride has ended. The link answers "did she
//     get there?", not "where has she been?".
func (s *Server) handleFollow(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	// Belt and braces with the middleware: the page is noindex too, and a
	// header on the JSON covers the crawler that never loads the page.
	w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive")
	// A live position has no business in a CDN or a browser's back button.
	w.Header().Set("Cache-Control", "no-store")

	view, err := s.Safety.Follow(r.Context(), token)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name":       view.Name,
		"title":      view.Title,
		"status":     view.Status,
		"lat":        view.Lat,
		"lng":        view.Lng,
		"speed":      view.Speed,
		"at":         view.At,
		"expires_at": view.ExpiresAt,
		"finished":   view.Finished,
	})
}

// --- ride telemetry -------------------------------------------------------

func (s *Server) handleSetTelemetry(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body struct {
		Score        int32   `json:"score"`
		HarshBrakes  int32   `json:"harsh_brakes"`
		HarshAccels  int32   `json:"harsh_accels"`
		MaxLeanLeft  float64 `json:"max_lean_left_deg"`
		MaxLeanRight float64 `json:"max_lean_right_deg"`
		// Optional: an older build does not send it, and a ride with no top
		// speed on file stays on the boards rather than being assumed fast.
		MaxSpeedMs *float64 `json:"max_speed_ms"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	// A rider may only report their own ride, and only one they are on. Get
	// is the membership check; the detail it returns is not wanted here.
	if _, err := s.Rides.Get(r.Context(), userID, rideID); err != nil {
		writeDomainError(w, err)
		return
	}
	err := s.Safety.SetTelemetry(r.Context(), userID, rideID, safety.Telemetry{
		Score:        body.Score,
		HarshBrakes:  body.HarshBrakes,
		HarshAccels:  body.HarshAccels,
		MaxLeanLeft:  body.MaxLeanLeft,
		MaxLeanRight: body.MaxLeanRight,
		MaxSpeedMs:   body.MaxSpeedMs,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleGetTelemetry(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	row, err := s.Safety.Telemetry(r.Context(), userID, rideID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Nulls all the way down for a ride from before this feature, or one
	// whose rider never calibrated. That has to read as "no score" rather
	// than as zero, which would look like the worst ride ever recorded.
	writeJSON(w, http.StatusOK, map[string]any{
		"score":              row.SafetyScore,
		"harsh_brakes":       row.HarshBrakes,
		"harsh_accels":       row.HarshAccels,
		"max_lean_left_deg":  row.MaxLeanLeftDeg,
		"max_lean_right_deg": row.MaxLeanRightDeg,
	})
}

// --- the volunteer pool ---------------------------------------------------

type angelResponse struct {
	// The switch. False means this rider is not in the pool at all and there
	// is no row holding a position for them.
	Enabled bool `json:"enabled"`
	// When the coarse square was last refreshed, or null when the app has
	// not had a fix to spare yet.
	SeenAt *time.Time `json:"seen_at"`
	// Whether that square is fresh enough to be a candidate. Derived, so the
	// settings screen and the ladder cannot disagree about it.
	Findable bool `json:"findable"`
	// How stale a position may be, in seconds, so the app can explain the
	// answer above without hard-coding a number this server owns.
	StaleAfterSeconds int `json:"stale_after_s"`
}

func angelOf(st safety.AngelStatus) angelResponse {
	return angelResponse{
		Enabled:           st.Enabled,
		SeenAt:            st.SeenAt,
		Findable:          st.Findable,
		StaleAfterSeconds: int(domain.AngelStaleAfter / time.Second),
	}
}

func (s *Server) handleGetAngel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	st, err := s.Safety.AngelStatus(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, angelOf(st))
}

// handleSetAngel is the opt-in switch, both ways.
//
// One endpoint with a boolean rather than a POST and a DELETE, because this
// is a toggle on a settings screen and the two shapes would drift. Switching
// off deletes the row, and with it the last known square: a rider who opts
// out is entitled to assume their position went too.
func (s *Server) handleSetAngel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		Enabled bool `json:"enabled"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	if !body.Enabled {
		if err := s.Safety.DisableAngel(r.Context(), userID); err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, angelOf(safety.AngelStatus{}))
		return
	}
	st, err := s.Safety.EnableAngel(r.Context(), userID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, angelOf(st))
}

// handleRefreshAngel records a volunteer's coarse square.
//
// Called by the app when it already has a fix for its own reasons -- a ride
// ending, the hazard map being read -- and never on a schedule of its own.
// That is the whole battery argument, and it is why there is no background
// task anywhere in the client that calls this.
//
// The coordinates are rounded to about a kilometre on the way in, server-side.
// A client is not something to trust with somebody else's privacy guarantee.
func (s *Server) handleRefreshAngel(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	var body struct {
		Lat float64 `json:"lat"`
		Lng float64 `json:"lng"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	st, err := s.Safety.RefreshAngel(r.Context(), userID, body.Lat, body.Lng)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, angelOf(st))
}

// handleViewAlert is the volunteer who answered, opening the map.
//
// The only path in this product that ever discloses one rider's position to
// another who is not on their ride and not in their club, and it discloses it
// to exactly one person: whoever holds acked_by. The rule is a WHERE clause
// in GetSOSAlertForViewer, not a check here, because a check here is
// something a later refactor can drop.
//
// Eighteen volunteers woken by the same alert and not answering read nothing,
// forever. A rider who was never woken at all gets the same 404 as one who
// was -- telling them apart would confirm the alert exists.
func (s *Server) handleViewAlert(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	id, ok := parseUUIDParam(w, r, "alertId", "alert id")
	if !ok {
		return
	}
	view, err := s.Safety.ViewAlert(r.Context(), userID, id)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := alertOf(view.Alert)
	writeJSON(w, http.StatusOK, map[string]any{
		"alert": out,
		"name":  view.Name,
	})
}
