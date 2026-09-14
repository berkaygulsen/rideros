package httpx

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/road-crew/api/internal/auth"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

const (
	testSecret    = "http-test-secret"
	testWebOrigin = "https://rideros.com.tr"
)

type noRooms struct{}

func (noRooms) EnsureRoom(context.Context, uuid.UUID) error                   { return nil }
func (noRooms) DeleteRoom(context.Context, uuid.UUID) error                   { return nil }
func (noRooms) RemoveParticipant(context.Context, uuid.UUID, uuid.UUID) error { return nil }
func (noRooms) CreateToken(r, u uuid.UUID, _ string) (livekitx.Token, error) {
	return livekitx.Token{JWT: "jwt", URL: "ws://lk", Room: livekitx.RoomName(r), ExpiresAt: time.Now()}, nil
}

type client struct {
	t   *testing.T
	srv *httptest.Server
}

func newClient(t *testing.T) client {
	t.Helper()
	pool := testdb.Pool(t)
	users := user.New(pool)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s := &Server{
		Log:        log,
		Pool:       pool,
		Auth:       auth.NewVerifier("authenticated").WithHS256(testSecret),
		Users:      users,
		Rides:      ride.New(ride.Deps{Pool: pool, Users: users, Rooms: noRooms{}, JoinBaseURL: "https://app.test", Log: log}),
		WebOrigins: []string{testWebOrigin},
	}
	srv := httptest.NewServer(s.Router())
	t.Cleanup(srv.Close)
	return client{t: t, srv: srv}
}

func token(t *testing.T, sub uuid.UUID) string {
	t.Helper()
	raw := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   sub.String(),
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	s, err := raw.SignedString([]byte(testSecret))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func (c client) do(method, path string, sub uuid.UUID, body string) (int, map[string]any) {
	c.t.Helper()
	var r io.Reader
	if body != "" {
		r = bytes.NewBufferString(body)
	}
	req, err := http.NewRequest(method, c.srv.URL+path, r)
	if err != nil {
		c.t.Fatal(err)
	}
	if sub != uuid.Nil {
		req.Header.Set("Authorization", "Bearer "+token(c.t, sub))
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	out := map[string]any{}
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func errReason(body map[string]any) string {
	e, _ := body["error"].(map[string]any)
	s, _ := e["reason"].(string)
	return s
}

func TestJoinPreviewIsReadableFromTheWebsite(t *testing.T) {
	c := newClient(t)
	req, err := http.NewRequest(http.MethodGet, c.srv.URL+"/v1/join/ZZZZZZ", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", testWebOrigin)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()

	// The ride does not exist, but the browser still has to be allowed to read
	// the answer - otherwise the invite page shows nothing at all.
	if got := res.Header.Get("Access-Control-Allow-Origin"); got != testWebOrigin {
		t.Fatalf("allow-origin = %q, want %q", got, testWebOrigin)
	}
}

func TestErrorBodyCarriesReason(t *testing.T) {
	c := newClient(t)
	me := uuid.New()

	status, body := c.do(http.MethodGet, "/v1/users/me", me, "")
	if status != http.StatusNotFound || errReason(body) != "user_not_found" {
		t.Fatalf("status %d body %v", status, body)
	}

	status, body = c.do(http.MethodPost, "/v1/users/me", me, `{"nope":1}`)
	if status != http.StatusBadRequest || errReason(body) != "invalid_json" {
		t.Fatalf("unknown field: status %d body %v", status, body)
	}

	status, body = c.do(http.MethodGet, "/v1/rides", uuid.Nil, "")
	if status != http.StatusUnauthorized || errReason(body) != "missing_token" {
		t.Fatalf("no auth: status %d body %v", status, body)
	}
}

func TestPatchRideNullClearsAndCancel(t *testing.T) {
	c := newClient(t)
	owner := uuid.New()
	if status, body := c.do(http.MethodPost, "/v1/users/me", owner, ""); status != http.StatusOK {
		t.Fatalf("profile: %d %v", status, body)
	}

	status, body := c.do(http.MethodPost, "/v1/rides", owner, `{"title":"t","starts_at":"2030-01-01T10:00:00Z"}`)
	if status != http.StatusCreated {
		t.Fatalf("create: %d %v", status, body)
	}
	id := body["id"].(string)

	status, body = c.do(http.MethodPatch, "/v1/rides/"+id, owner, `{"title":"t2"}`)
	if status != http.StatusOK || body["starts_at"] == nil {
		t.Fatalf("absent starts_at must be kept: %d %v", status, body)
	}
	status, body = c.do(http.MethodPatch, "/v1/rides/"+id, owner, `{"starts_at":null}`)
	if status != http.StatusOK || body["starts_at"] != nil {
		t.Fatalf("null starts_at must clear: %d %v", status, body)
	}

	status, body = c.do(http.MethodPost, "/v1/rides/"+id+"/cancel", owner, "")
	if status != http.StatusOK || body["status"] != "cancelled" {
		t.Fatalf("cancel: %d %v", status, body)
	}
	status, body = c.do(http.MethodPost, "/v1/rides/"+id+"/cancel", owner, "")
	if status != http.StatusConflict || errReason(body) != "ride_cannot_cancel" {
		t.Fatalf("second cancel: %d %v", status, body)
	}
}
