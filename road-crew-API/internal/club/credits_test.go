package club

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
)

// The one thing money code has to get right, and the only reason this file
// exists: a join pays the club once and never again, however many times the
// rider leaves and comes back.
func TestAJoinPaysTheClubOnceAndARejoinPaysNothing(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "till", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	clubID := created.Club.ID

	// The owner's own membership was made by Create, not by Join, so it pays
	// nothing: the till starts empty.
	if got := e.balance(t, clubID); got != 0 {
		t.Fatalf("a new club starts with %d credits, want 0", got)
	}

	rider := e.newUser()
	for i := 0; i < 3; i++ {
		if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{Code: created.Club.Code}); err != nil {
			t.Fatalf("join %d: %v", i, err)
		}
		if err := e.svc.Leave(ctx, rider, clubID); err != nil {
			t.Fatalf("leave %d: %v", i, err)
		}
	}

	if got := e.balance(t, clubID); got != domain.ClubCreditPerJoin {
		t.Fatalf("three joins and three leaves paid %d, want %d", got, domain.ClubCreditPerJoin)
	}
	// The ledger has to agree with the balance, or the next support message
	// is one nobody can answer.
	if got := e.ledgerSum(t, clubID); got != e.balance(t, clubID) {
		t.Fatalf("ledger sums to %d, balance says %d", got, e.balance(t, clubID))
	}
	if n := e.ledgerRows(t, clubID, CreditJoin); n != 1 {
		t.Fatalf("%d join lines in the ledger, want 1", n)
	}
}

// Different riders are different credits. The key is the person, not the
// club, so one club earning from two riders is two lines.
func TestEachRiderEarnsTheirOwnCredit(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "two", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	for i := 0; i < 4; i++ {
		if _, err := e.svc.Join(ctx, e.newUser(), created.Club.ID, JoinInput{}); err != nil {
			t.Fatalf("join: %v", err)
		}
	}
	if got := e.balance(t, created.Club.ID); got != 4*domain.ClubCreditPerJoin {
		t.Fatalf("four riders paid %d, want %d", got, 4*domain.ClubCreditPerJoin)
	}
}

// Spending. The balance goes down by exactly what was spent, the ledger has
// a line for it, and the member gets Pro through the column RevenueCat does
// not own -- because a month written to users.plan would vanish at the next
// webhook.
func TestGrantingProSpendsTheTillAndSurvivesTheStore(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "grant", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	clubID := created.Club.ID

	// Earn enough for one month.
	var member uuid.UUID
	for i := 0; i < domain.ClubCreditPerProMonth; i++ {
		rider := e.newUser()
		if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
			t.Fatalf("join: %v", err)
		}
		member = rider
	}
	before := e.balance(t, clubID)
	if before != domain.ClubCreditPerProMonth {
		t.Fatalf("balance is %d, want %d", before, domain.ClubCreditPerProMonth)
	}

	till, err := e.svc.Grant(ctx, owner, clubID, member, 1)
	if err != nil {
		t.Fatalf("grant: %v", err)
	}
	if till.Balance != 0 {
		t.Fatalf("balance after spending the lot is %d, want 0", till.Balance)
	}
	if got := e.ledgerSum(t, clubID); got != 0 {
		t.Fatalf("ledger sums to %d after earning and spending the same amount, want 0", got)
	}

	u, err := e.q.GetUser(ctx, member)
	if err != nil {
		t.Fatalf("get member: %v", err)
	}
	if u.ProGrantUntil == nil {
		t.Fatal("the member received no granted Pro at all")
	}
	// The store's own columns are untouched, which is the whole point of the
	// separate one: a RevenueCat webhook overwrites plan and plan_expires_at
	// and must not be able to take this month away.
	if u.Plan != domain.PlanFree {
		t.Fatalf("plan was written to (%q); the store owns that column", u.Plan)
	}
	if !domain.IsPro(u.Plan, u.PlanExpiresAt, u.ProGrantUntil) {
		t.Fatal("a member with granted Pro does not read as entitled")
	}
}

// Overspending. The balance is a CHECK on the column, so a club that tries to
// spend what it has not got is refused by Postgres and the ledger line rolls
// back with it -- there is no arithmetic in Go that can be wrong here.
func TestAClubCannotSpendCreditItDoesNotHave(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "broke", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	clubID := created.Club.ID

	member := e.newUser()
	if _, err := e.svc.Join(ctx, member, clubID, JoinInput{}); err != nil {
		t.Fatalf("join: %v", err)
	}

	_, err = e.svc.Grant(ctx, owner, clubID, member, 1)
	wantReason(t, err, domain.ErrConflict, domain.ReasonNoCredit)

	if got := e.balance(t, clubID); got != domain.ClubCreditPerJoin {
		t.Fatalf("a refused grant moved the balance to %d", got)
	}
	if n := e.ledgerRows(t, clubID, CreditGrant); n != 0 {
		t.Fatalf("a refused grant left %d lines in the ledger", n)
	}
	u, err := e.q.GetUser(ctx, member)
	if err != nil {
		t.Fatalf("get member: %v", err)
	}
	if u.ProGrantUntil != nil {
		t.Fatal("a refused grant still handed out Pro")
	}
}

// A retried grant is the same grant. The client that times out and sends the
// request again must not spend the till twice.
func TestARetriedGrantSpendsTheTillOnce(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "retry", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	clubID := created.Club.ID

	var member uuid.UUID
	for i := 0; i < 2*domain.ClubCreditPerProMonth; i++ {
		rider := e.newUser()
		if _, err := e.svc.Join(ctx, rider, clubID, JoinInput{}); err != nil {
			t.Fatalf("join: %v", err)
		}
		member = rider
	}

	for i := 0; i < 3; i++ {
		if _, err := e.svc.Grant(ctx, owner, clubID, member, 1); err != nil {
			t.Fatalf("grant %d: %v", i, err)
		}
	}
	want := 2*domain.ClubCreditPerProMonth - domain.ClubCreditPerProMonth
	if got := e.balance(t, clubID); got != want {
		t.Fatalf("three identical grants spent down to %d, want %d", got, want)
	}
	if n := e.ledgerRows(t, clubID, CreditGrant); n != 1 {
		t.Fatalf("three identical grants left %d ledger lines, want 1", n)
	}
}

// The club's money, and only the owner spends it. A moderator who can hand
// out Pro is a moderator who hands it to themselves.
func TestOnlyTheOwnerSpendsTheTill(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := e.newPro()
	created, err := e.svc.Create(ctx, owner, CreateInput{Name: "rank", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	clubID := created.Club.ID

	mod := e.newUser()
	if _, err := e.svc.Join(ctx, mod, clubID, JoinInput{}); err != nil {
		t.Fatalf("join: %v", err)
	}
	if _, err := e.svc.SetRole(ctx, owner, clubID, mod, domain.ClubModerator); err != nil {
		t.Fatalf("set role: %v", err)
	}
	_, err = e.svc.Grant(ctx, mod, clubID, mod, 1)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonClubRoleRequired)

	// And the recipient has to be in the club: otherwise a president with a
	// spare account turns the club's till into their own subscription.
	_, err = e.svc.Grant(ctx, owner, clubID, e.newUser(), 1)
	wantReason(t, err, domain.ErrInvalid, domain.ReasonCreditGrantee)
}

// --- helpers --------------------------------------------------------------

func (e env) balance(t *testing.T, clubID uuid.UUID) int {
	t.Helper()
	row, err := e.q.GetClubByID(context.Background(), clubID)
	if err != nil {
		t.Fatalf("get club: %v", err)
	}
	return int(row.ProCredits)
}

func (e env) ledgerSum(t *testing.T, clubID uuid.UUID) int {
	t.Helper()
	var sum int
	err := e.pool.QueryRow(context.Background(),
		`SELECT COALESCE(sum(delta), 0)::int FROM club_credit_events WHERE club_id = $1`,
		clubID).Scan(&sum)
	if err != nil {
		t.Fatalf("ledger sum: %v", err)
	}
	return sum
}

func (e env) ledgerRows(t *testing.T, clubID uuid.UUID, kind string) int {
	t.Helper()
	var n int
	err := e.pool.QueryRow(context.Background(),
		`SELECT count(*)::int FROM club_credit_events WHERE club_id = $1 AND kind = $2`,
		clubID, kind).Scan(&n)
	if err != nil {
		t.Fatalf("ledger rows: %v", err)
	}
	return n
}
