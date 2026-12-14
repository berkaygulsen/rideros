package httpx

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

// The handshake ticket, and why it exists.
//
// React Native cannot attach a header to a WebSocket handshake, so the ride
// and club sockets used to carry the rider's Supabase access token in the
// query string. Everything that keeps an access log -- nginx first -- writes
// that query string down, and what it writes down is the whole account for
// the rest of the token's hour.
//
// So the client now asks for a ticket over an ordinary authenticated request,
// with the bearer token in the Authorization header where it belongs, and puts
// the ticket in the socket URL instead. What ends up in a log is then a
// credential that the handshake already spent, that would have died inside a
// minute regardless, and that could only ever have opened one room.
//
// See 0019_ws_tickets for the table, and requireAuth for the handshake.

type wsTicketResponse struct {
	Ticket    string `json:"ticket"`
	ExpiresAt string `json:"expires_at"`
}

func (s *Server) handleRideWSTicket(w http.ResponseWriter, r *http.Request) {
	rideID, ok := parseRideID(w, r)
	if !ok {
		return
	}
	s.issueWSTicket(w, r, domain.WSScopeRide, rideID)
}

func (s *Server) handleClubWSTicket(w http.ResponseWriter, r *http.Request) {
	clubID, ok := parseUUIDParam(w, r, "id", "club id")
	if !ok {
		return
	}
	s.issueWSTicket(w, r, domain.WSScopeClub, clubID)
}

// issueWSTicket mints one ticket for one rider and one room.
//
// Membership is deliberately not checked here. The socket handler still runs
// its own check after the upgrade -- AssertLiveMember for a ride, Clubs.Get
// for a club -- and that check is the authorisation. Doing it twice would mean
// a rider who is kicked in the second between minting and connecting gets in,
// which is exactly the bug a second check invites. A ticket says who you are
// and which door it fits, nothing more.
func (s *Server) issueWSTicket(w http.ResponseWriter, r *http.Request, scope string, resourceID uuid.UUID) {
	userID, _ := currentUser(r)

	raw := make([]byte, domain.WSTicketBytes)
	if _, err := rand.Read(raw); err != nil {
		writeDomainError(w, err)
		return
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	// Only the hash is stored -- the same as a follow token in Phase 3. A dump
	// of ws_tickets hands an attacker nothing that opens a socket.
	sum := sha256.Sum256([]byte(token))

	expiresAt, err := sqlcdb.New(s.Pool).CreateWSTicket(r.Context(), sqlcdb.CreateWSTicketParams{
		TokenHash:  sum[:],
		UserID:     userID,
		Scope:      scope,
		ResourceID: resourceID,
		TtlS:       int32(domain.WSTicketTTL / time.Second),
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Returned exactly once, here: nothing can show it again.
	writeJSON(w, http.StatusCreated, wsTicketResponse{
		Ticket:    token,
		ExpiresAt: expiresAt.UTC().Format(time.RFC3339),
	})
}

// ticketScope is the room a redeemed ticket was minted for, carried to the
// socket handler so it can refuse one cut for a different door.
type ticketScope struct {
	kind     string
	resource uuid.UUID
}

type ticketKey struct{}

// redeemWSTicket spends a ticket and reports who it belonged to.
//
// Single use is the DELETE ... RETURNING in RedeemWSTicket, not a flag here:
// the row is read and destroyed in one statement, so a second handshake with
// the same token finds nothing whether it arrives a millisecond later or an
// hour later out of a log file.
func (s *Server) redeemWSTicket(ctx context.Context, token string) (uuid.UUID, ticketScope, error) {
	// Hashed before the lookup, so an invalid ticket costs the same as a valid
	// one and the token itself never reaches a query plan or an error string.
	sum := sha256.Sum256([]byte(strings.TrimSpace(token)))
	row, err := sqlcdb.New(s.Pool).RedeemWSTicket(ctx, sum[:])
	if errors.Is(err, pgx.ErrNoRows) {
		// Spent, expired and never-existed are one answer.
		return uuid.Nil, ticketScope{}, domain.E(domain.ErrUnauthorized, domain.ReasonTicketInvalid, "invalid ticket")
	}
	if err != nil {
		return uuid.Nil, ticketScope{}, err
	}
	return row.UserID, ticketScope{kind: row.Scope, resource: row.ResourceID}, nil
}

// assertTicketScope refuses a socket opened with a ticket for another room.
//
// A request that authenticated with a bearer token carries no ticket and
// passes straight through: the handler's own membership check is what guards
// it, and that is also what keeps the old clients working. A ticket that does
// not match has already been burnt by the redeem, which is the right way
// round -- a mis-aimed ticket is not worth retrying.
func assertTicketScope(w http.ResponseWriter, r *http.Request, kind string, id uuid.UUID) bool {
	t, ok := r.Context().Value(ticketKey{}).(ticketScope)
	if !ok || (t.kind == kind && t.resource == id) {
		return true
	}
	writeDomainError(w, domain.E(domain.ErrForbidden, domain.ReasonTicketScope, "ticket is for another room"))
	return false
}
