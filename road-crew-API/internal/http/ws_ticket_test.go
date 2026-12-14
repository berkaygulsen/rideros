package httpx

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/auth"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
)

// ticketEnv is a server with nothing in it but what a ticket needs: the pool
// it is written to and the verifier that says who is asking. No ride service
// and no club service, because minting a ticket deliberately does not consult
// either -- the socket still runs the membership check itself.
type ticketEnv struct {
	t    *testing.T
	api  *Server
	srv  *httptest.Server
	pool *pgxpool.Pool
}

func newTicketEnv(t *testing.T) ticketEnv {
	t.Helper()
	pool := testdb.Pool(t)
	api := &Server{
		Log:        slog.New(slog.NewTextHandler(io.Discard, nil)),
		Pool:       pool,
		Auth:       auth.NewVerifier("authenticated").WithHS256(testSecret),
		WebOrigins: []string{testWebOrigin},
	}
	srv := httptest.NewServer(api.Router())
	t.Cleanup(srv.Close)
	return ticketEnv{t: t, api: api, srv: srv, pool: pool}
}

// mint asks for a ticket the way the app does: an ordinary POST with the
// bearer token in the Authorization header and nothing in the query string.
func (e ticketEnv) mint(path string, sub uuid.UUID) (int, string) {
	e.t.Helper()
	req, err := http.NewRequest(http.MethodPost, e.srv.URL+path, bytes.NewBufferString(""))
	if err != nil {
		e.t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token(e.t, sub))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	body := map[string]any{}
	_ = json.NewDecoder(res.Body).Decode(&body)
	ticket, _ := body["ticket"].(string)
	return res.StatusCode, ticket
}

// TestWSTicketIsSingleUseShortLivedAndScoped is the whole security argument
// for putting a ticket in a socket URL instead of a bearer token: whatever
// nginx writes down is already spent, dies in a minute anyway, and never fit
// anything but one door.
func TestWSTicketIsSingleUseShortLivedAndScoped(t *testing.T) {
	e := newTicketEnv(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	rideID := uuid.New()

	status, ticket := e.mint("/v1/rides/"+rideID.String()+"/ws/ticket", rider)
	if status != http.StatusCreated || ticket == "" {
		t.Fatalf("mint: status %d ticket %q", status, ticket)
	}

	// The token is returned once and never stored: only its hash is on the row.
	sum := sha256.Sum256([]byte(ticket))
	var stored int
	if err := e.pool.QueryRow(ctx,
		`SELECT count(*)::int FROM ws_tickets WHERE token_hash = $1`, sum[:]).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != 1 {
		t.Fatalf("stored rows = %d, want 1", stored)
	}

	// First use works and says who and where.
	userID, scope, err := e.api.redeemWSTicket(ctx, ticket)
	if err != nil {
		t.Fatalf("first redeem: %v", err)
	}
	if userID != rider || scope.kind != domain.WSScopeRide || scope.resource != rideID {
		t.Fatalf("redeemed %v %+v, want %v ride %v", userID, scope, rider, rideID)
	}

	// Second use finds nothing. This is the property a leaked access log
	// depends on, so it is checked rather than assumed.
	if _, _, err := e.api.redeemWSTicket(ctx, ticket); domain.ReasonOf(err) != domain.ReasonTicketInvalid {
		t.Fatalf("second redeem: %v (reason %q)", err, domain.ReasonOf(err))
	}

	// A ticket that has run out of its minute is refused, and refused with the
	// same answer as one that never existed.
	expired := e.insertTicket(ctx, rider, domain.WSScopeRide, rideID, "-1 second")
	if _, _, err := e.api.redeemWSTicket(ctx, expired); domain.ReasonOf(err) != domain.ReasonTicketInvalid {
		t.Fatalf("expired redeem: %v (reason %q)", err, domain.ReasonOf(err))
	}
	// And the sweep takes the row it left behind.
	if e.countTickets(ctx, rider) == 0 {
		t.Fatal("expired ticket should still be on the table before the sweep")
	}
	if _, err := sqlcdb.New(e.pool).DeleteExpiredWSTickets(ctx); err != nil {
		t.Fatal(err)
	}
	if n := e.countTickets(ctx, rider); n != 0 {
		t.Fatalf("after sweep: %d rows left, want 0", n)
	}
}

// TestWSTicketDoesNotOpenAnotherRoom covers the scope half: a ticket minted
// for one ride must not open a different ride's socket, or a club's.
func TestWSTicketDoesNotOpenAnotherRoom(t *testing.T) {
	mine, theirs := uuid.New(), uuid.New()
	r := httptest.NewRequest(http.MethodGet, "/v1/rides/"+theirs.String()+"/ws", nil)
	r = r.WithContext(context.WithValue(r.Context(), ticketKey{},
		ticketScope{kind: domain.WSScopeRide, resource: mine}))

	w := httptest.NewRecorder()
	if assertTicketScope(w, r, domain.WSScopeRide, theirs) {
		t.Fatal("a ticket for another ride was accepted")
	}
	if w.Code != http.StatusForbidden {
		t.Fatalf("status %d, want 403", w.Code)
	}

	// Same id, wrong kind: a club ticket is not a ride ticket.
	w = httptest.NewRecorder()
	if assertTicketScope(w, r, domain.WSScopeClub, mine) {
		t.Fatal("a ride ticket opened a club socket")
	}

	// Its own room passes.
	w = httptest.NewRecorder()
	if !assertTicketScope(w, r, domain.WSScopeRide, mine) {
		t.Fatalf("own room refused: %d", w.Code)
	}

	// ponytail: an old client authenticates with a bearer token and carries no
	// ticket at all. It must still pass -- the socket's own membership check is
	// what guards it. Delete this case with the access_token branch.
	legacy := httptest.NewRequest(http.MethodGet, "/v1/rides/"+theirs.String()+"/ws", nil)
	w = httptest.NewRecorder()
	if !assertTicketScope(w, legacy, domain.WSScopeRide, theirs) {
		t.Fatalf("legacy bearer handshake refused: %d", w.Code)
	}
}

func TestWSTicketNeedsAuthentication(t *testing.T) {
	e := newTicketEnv(t)
	res, err := http.Post(e.srv.URL+"/v1/rides/"+uuid.New().String()+"/ws/ticket", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status %d, want 401", res.StatusCode)
	}
}

func (e ticketEnv) insertTicket(ctx context.Context, user uuid.UUID, scope string, resource uuid.UUID, offset string) string {
	e.t.Helper()
	raw := uuid.New().String()
	sum := sha256.Sum256([]byte(raw))
	_, err := e.pool.Exec(ctx,
		`INSERT INTO ws_tickets (token_hash, user_id, scope, resource_id, expires_at)
		 VALUES ($1, $2, $3, $4, now() + $5::interval)`,
		sum[:], user, scope, resource, offset)
	if err != nil {
		e.t.Fatal(err)
	}
	return raw
}

func (e ticketEnv) countTickets(ctx context.Context, user uuid.UUID) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(ctx,
		`SELECT count(*)::int FROM ws_tickets WHERE user_id = $1`, user).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}
