package httpx

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/road-crew/api/internal/bus"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/ride"
)

const (
	wsWriteWait  = 10 * time.Second
	wsPongWait   = 60 * time.Second
	wsPingPeriod = 25 * time.Second
	// A location frame is a couple of hundred bytes; anything larger is junk.
	wsMaxMessage = 4 << 10
)

// The clients are native apps authenticating with a bearer token, not a
// cookie, so there is no cross-site request to forge and no origin to check.
var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 4096,
	CheckOrigin:     func(*http.Request) bool { return true },
}

type locationRequest struct {
	Lat      float64  `json:"lat"`
	Lng      float64  `json:"lng"`
	Heading  *float64 `json:"heading"`
	Speed    *float64 `json:"speed"`
	Accuracy *float64 `json:"accuracy"`
	// Kilometres left in the tank, worked out on the phone from the active
	// bike. Absent when the rider has not told the garage what it holds.
	RangeKM *float64 `json:"range_km"`
	// Epoch milliseconds. Absent means "now".
	TS *int64 `json:"ts"`
}

func (b locationRequest) point() location.Point {
	p := location.Point{
		Lat:      b.Lat,
		Lng:      b.Lng,
		Heading:  b.Heading,
		Speed:    b.Speed,
		Accuracy: b.Accuracy,
		RangeKM:  b.RangeKM,
	}
	if b.TS != nil {
		p.At = time.UnixMilli(*b.TS)
	}
	return p
}

func (s *Server) handlePutLocation(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body locationRequest
	if err := decodeJSON(w, r, &body); err != nil {
		writeDomainError(w, err)
		return
	}
	accepted, err := s.Rides.PutLocation(r.Context(), userID, rideID, body.point())
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// A throttled fix is not a failure: the client keeps its own cadence and
	// the server simply drops the extra points.
	writeJSON(w, http.StatusOK, map[string]bool{"accepted": accepted})
}

func (s *Server) handleGetLocations(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	riders, err := s.Rides.Locations(r.Context(), userID, rideID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"riders": riders})
}

type sosRequest struct {
	Lat  *float64 `json:"lat"`
	Lng  *float64 `json:"lng"`
	Note string   `json:"note"`
}

func (s *Server) handleSOS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	var body sosRequest
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &body); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	event, err := s.Rides.SOS(r.Context(), userID, rideID, ride.SOSInput{
		Lat:  body.Lat,
		Lng:  body.Lng,
		Note: body.Note,
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":         event.ID.String(),
		"user_id":    event.UserID.String(),
		"lat":        event.Lat,
		"lng":        event.Lng,
		"note":       event.Note,
		"created_at": event.CreatedAt.UTC().Format(time.RFC3339),
	})
}

// handleRideWS carries the live map in both directions: the client sends its
// fixes and receives everyone else's, plus SOS and ride lifecycle events.
func (s *Server) handleRideWS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	// Authorize before upgrading so a rejected client sees a real HTTP error
	// instead of a socket that opens and immediately closes.
	if !assertTicketScope(w, r, domain.WSScopeRide, rideID) {
		return
	}
	if err := s.Rides.AssertLiveMember(r.Context(), userID, rideID); err != nil {
		writeDomainError(w, err)
		return
	}

	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return // Upgrade already wrote the response
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	sub := s.Live.Subscribe(ctx, rideID)
	defer func() { _ = sub.Close() }()

	riders, err := s.Live.Snapshot(ctx, rideID)
	if err != nil {
		s.Log.WarnContext(ctx, "ws snapshot", "ride_id", rideID, "err", err)
		riders = nil
	}
	if err := writeWS(conn, map[string]any{"type": "snapshot", "riders": riders}); err != nil {
		return
	}

	go s.readWS(ctx, cancel, conn, rideID, userID)

	ticker := time.NewTicker(wsPingPeriod)
	defer ticker.Stop()
	events := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, open := <-events:
			if !open {
				return
			}
			_ = conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
			if err := conn.WriteMessage(websocket.TextMessage, []byte(msg.Payload)); err != nil {
				return
			}
			if rideIsOver(msg.Payload) {
				// Nothing more will ever arrive on this channel.
				_ = conn.WriteControl(websocket.CloseMessage,
					websocket.FormatCloseMessage(websocket.CloseNormalClosure, "ride ended"),
					time.Now().Add(wsWriteWait))
				return
			}
		case <-ticker.C:
			if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(wsWriteWait)); err != nil {
				return
			}
		}
	}
}

// handleClubWS streams one club's feed: new posts, edits, pins, likes,
// comments and membership.
// Unlike the ride socket it only writes — a feed has nothing to send upwards
// that a normal request would not do better.
func (s *Server) handleClubWS(w http.ResponseWriter, r *http.Request) {
	userID, _ := currentUser(r)
	clubID, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	// Authorize before upgrading so a rejected client sees a real HTTP error.
	if !assertTicketScope(w, r, domain.WSScopeClub, clubID) {
		return
	}
	if _, err := s.Clubs.Get(r.Context(), userID, clubID); err != nil {
		writeDomainError(w, err)
		return
	}

	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	sub := s.Bus.Subscribe(ctx, bus.ClubChannel(clubID))
	defer func() { _ = sub.Close() }()

	// Nothing is read from this socket, but pongs have to arrive or a dead
	// connection would sit here until the process restarts.
	go func() {
		defer cancel()
		conn.SetReadLimit(wsMaxMessage)
		_ = conn.SetReadDeadline(time.Now().Add(wsPongWait))
		conn.SetPongHandler(func(string) error {
			return conn.SetReadDeadline(time.Now().Add(wsPongWait))
		})
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()

	ticker := time.NewTicker(wsPingPeriod)
	defer ticker.Stop()
	events := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, open := <-events:
			if !open {
				return
			}
			_ = conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
			if err := conn.WriteMessage(websocket.TextMessage, []byte(msg.Payload)); err != nil {
				return
			}
			if clubIsGone(msg.Payload) {
				_ = conn.WriteControl(websocket.CloseMessage,
					websocket.FormatCloseMessage(websocket.CloseNormalClosure, "club deleted"),
					time.Now().Add(wsWriteWait))
				return
			}
		case <-ticker.C:
			if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(wsWriteWait)); err != nil {
				return
			}
		}
	}
}

func clubIsGone(payload string) bool {
	var frame struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal([]byte(payload), &frame); err != nil {
		return false
	}
	return frame.Type == "club_deleted"
}

func (s *Server) readWS(ctx context.Context, cancel context.CancelFunc, conn *websocket.Conn, rideID, userID uuid.UUID) {
	defer cancel()
	conn.SetReadLimit(wsMaxMessage)
	_ = conn.SetReadDeadline(time.Now().Add(wsPongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(wsPongWait))
	})
	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var frame struct {
			Type string `json:"type"`
			locationRequest
		}
		if err := json.Unmarshal(data, &frame); err != nil {
			continue // ignore malformed frames rather than dropping the rider
		}
		if frame.Type != "location" {
			continue
		}
		if _, err := s.Rides.PutLocation(ctx, userID, rideID, frame.point()); err != nil {
			// Membership or ride status changed under the rider: stop here and
			// let them reconnect, which will return the real reason.
			if domain.ReasonOf(err) != "" {
				return
			}
			s.Log.WarnContext(ctx, "ws location", "ride_id", rideID, "user_id", userID, "err", err)
		}
	}
}

func writeWS(conn *websocket.Conn, v any) error {
	body, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_ = conn.SetWriteDeadline(time.Now().Add(wsWriteWait))
	return conn.WriteMessage(websocket.TextMessage, body)
}

// rideIsOver reports whether a broadcast says the ride stopped running.
func rideIsOver(payload string) bool {
	var frame struct {
		Type   string `json:"type"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal([]byte(payload), &frame); err != nil {
		return false
	}
	return frame.Type == "ride" &&
		(frame.Status == domain.StatusEnded || frame.Status == domain.StatusCancelled)
}
