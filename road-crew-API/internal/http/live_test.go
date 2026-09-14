package httpx

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/road-crew/api/internal/auth"
	"github.com/road-crew/api/internal/history"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

// newLiveClient is newClient plus the Redis-backed live state, so only the
// tests that need a live map are skipped when Redis is not configured.
func newLiveClient(t *testing.T) client {
	t.Helper()
	pool := testdb.Pool(t)
	live := location.New(testdb.Redis(t))
	users := user.New(pool)
	hist := history.New(pool, live, nil)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s := &Server{
		Log:   log,
		Pool:  pool,
		Auth:  auth.NewVerifier("authenticated").WithHS256(testSecret),
		Users: users,
		Rides: ride.New(ride.Deps{
			Pool: pool, Users: users, Rooms: noRooms{}, Live: live, History: hist,
			JoinBaseURL: "https://app.test", Log: log,
		}),
		Live:       live,
		History:    hist,
		WebOrigins: []string{testWebOrigin},
	}
	srv := httptest.NewServer(s.Router())
	t.Cleanup(srv.Close)
	return client{t: t, srv: srv}
}

func TestLiveMapSocket(t *testing.T) {
	c := newLiveClient(t)
	owner := uuid.New()
	c.do(http.MethodPost, "/v1/users/me", owner, `{"username":"ws_owner_`+owner.String()[:8]+`"}`)

	status, body := c.do(http.MethodPost, "/v1/rides", owner, `{"title":"ws","visibility":"public"}`)
	if status != http.StatusCreated {
		t.Fatalf("create ride: %d %v", status, body)
	}
	rideID, _ := body["id"].(string)

	// A draft ride has no live map yet.
	if status, body := c.do(http.MethodGet, "/v1/rides/"+rideID+"/locations", owner, ""); status != http.StatusConflict {
		t.Fatalf("locations on a draft ride: %d %v", status, body)
	}
	if status, body := c.do(http.MethodPost, "/v1/rides/"+rideID+"/start", owner, ""); status != http.StatusOK {
		t.Fatalf("start ride: %d %v", status, body)
	}

	// The handshake carries the token in the query, as the mobile client does.
	wsURL := strings.Replace(c.srv.URL, "http://", "ws://", 1) +
		"/v1/rides/" + rideID + "/ws?access_token=" + token(t, owner)
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if resp != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer func() { _ = conn.Close() }()

	if frame := readFrame(t, conn); frame["type"] != "snapshot" {
		t.Fatalf("first frame = %v, want a snapshot", frame)
	}

	// A fix sent over the socket comes back to every watcher, this one included.
	if err := conn.WriteJSON(map[string]any{"type": "location", "lat": 41.01, "lng": 29.01, "speed": 22.5}); err != nil {
		t.Fatal(err)
	}
	frame := readFrame(t, conn)
	if frame["type"] != "location" {
		t.Fatalf("frame = %v, want a location", frame)
	}

	if status, body := c.do(http.MethodPost, "/v1/rides/"+rideID+"/sos", owner, `{"note":"test"}`); status != http.StatusCreated {
		t.Fatalf("sos: %d %v", status, body)
	}
	if frame := readFrame(t, conn); frame["type"] != "sos" {
		t.Fatalf("frame = %v, want an sos", frame)
	}

	// Ending the ride closes the socket after announcing it.
	if status, body := c.do(http.MethodPost, "/v1/rides/"+rideID+"/end", owner, ""); status != http.StatusOK {
		t.Fatalf("end: %d %v", status, body)
	}
	if frame := readFrame(t, conn); frame["type"] != "ride" || frame["status"] != "ended" {
		t.Fatalf("frame = %v, want the ride to report ended", frame)
	}
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, _, err := conn.ReadMessage(); err == nil {
		t.Fatal("socket stayed open after the ride ended")
	}

	// The finished ride is readable as history.
	status, body = c.do(http.MethodGet, "/v1/history/"+rideID, owner, "")
	if status != http.StatusOK {
		t.Fatalf("history: %d %v", status, body)
	}
	events, _ := body["events"].([]any)
	if len(events) != 1 {
		t.Fatalf("history events = %v, want the sos", body["events"])
	}
}

func readFrame(t *testing.T, conn *websocket.Conn) map[string]any {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	_, data, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("read frame: %v", err)
	}
	out := map[string]any{}
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatalf("decode frame %q: %v", data, err)
	}
	return out
}
