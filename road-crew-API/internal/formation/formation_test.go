package formation

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
)

type env struct {
	svc  *Service
	q    *sqlcdb.Queries
	pool *pgxpool.Pool
}

// No Live: every broadcast in this package is best-effort by construction, so
// a test that needed Redis to prove a junction was released would be testing
// Redis. The release rule is the thing worth pinning down.
func setup(t *testing.T) env {
	t.Helper()
	pool := testdb.Pool(t)
	return env{svc: New(Deps{Pool: pool}), q: sqlcdb.New(pool), pool: pool}
}

func wantReason(t *testing.T, err error, kind error, reason string) {
	t.Helper()
	if !errors.Is(err, kind) || domain.ReasonOf(err) != reason {
		t.Fatalf("want %v/%s, got %v (reason %q)", kind, reason, err, domain.ReasonOf(err))
	}
}

// ride makes a live ride with the given owner and riders joined.
func (e env) ride(t *testing.T, owner uuid.UUID, riders ...uuid.UUID) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	id := uuid.New()
	if _, err := e.q.CreateRide(ctx, sqlcdb.CreateRideParams{
		ID:          id,
		Code:        id.String()[:8],
		OwnerID:     owner,
		Title:       "test",
		Visibility:  domain.VisibilityPrivate,
		InviteToken: id.String(),
	}); err != nil {
		t.Fatalf("create ride: %v", err)
	}
	if _, err := e.q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
		RideID: id, UserID: owner, Role: domain.RoleOwner,
	}); err != nil {
		t.Fatalf("add owner: %v", err)
	}
	for _, r := range riders {
		if _, err := e.q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
			RideID: id, UserID: r, Role: domain.RoleRider,
		}); err != nil {
			t.Fatalf("add rider: %v", err)
		}
	}
	if _, err := e.q.StartRide(ctx, id); err != nil {
		t.Fatalf("start ride: %v", err)
	}
	return id
}

func TestDutyHasOneHolder(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, a, b := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)
	rideID := e.ride(t, owner, a, b)

	sweep := domain.DutySweep
	if _, err := e.svc.SetDuty(ctx, owner, rideID, a, &sweep); err != nil {
		t.Fatalf("assign sweep: %v", err)
	}
	// Handing it to somebody else takes it off the first holder in the same
	// transaction; the unique index must never be what refuses this.
	members, err := e.svc.SetDuty(ctx, owner, rideID, b, &sweep)
	if err != nil {
		t.Fatalf("reassign sweep: %v", err)
	}
	for _, m := range members {
		switch m.UserID {
		case a:
			if m.Duty != nil {
				t.Fatalf("old sweep kept the duty: %v", *m.Duty)
			}
		case b:
			if m.Duty == nil || *m.Duty != domain.DutySweep {
				t.Fatalf("new sweep did not get the duty: %v", m.Duty)
			}
		}
	}

	// And a rider cannot hand out duties.
	_, err = e.svc.SetDuty(ctx, a, rideID, a, &sweep)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonLeaderOnly)

	bogus := "wheelie"
	_, err = e.svc.SetDuty(ctx, owner, rideID, a, &bogus)
	wantReason(t, err, domain.ErrInvalid, domain.ReasonDutyInvalid)
}

func TestCornerMarkReleasesOnSweep(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner := testdb.NewUser(t, e.pool)
	marker, mid, sweep := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)
	rideID := e.ride(t, owner, marker, mid, sweep)

	duty := domain.DutySweep
	if _, err := e.svc.SetDuty(ctx, owner, rideID, sweep, &duty); err != nil {
		t.Fatalf("assign sweep: %v", err)
	}

	mark, err := e.svc.MarkCorner(ctx, marker, rideID, 41.0, 29.0)
	if err != nil {
		t.Fatalf("mark: %v", err)
	}
	// Four joined members, one of them holding the junction.
	if mark.Expected != 3 || !mark.HasSweep {
		t.Fatalf("want 3 expected with a sweep, got %d / %v", mark.Expected, mark.HasSweep)
	}
	// A second tap is the same junction, not a second one.
	again, err := e.svc.MarkCorner(ctx, marker, rideID, 41.0, 29.0)
	if err != nil || again.ID != mark.ID {
		t.Fatalf("second tap made a new mark: %v %v", again.ID, err)
	}

	// The two riders in the middle go past. Still waiting: the sweep decides.
	for _, id := range []uuid.UUID{owner, mid} {
		mark, err = e.svc.PassCorner(ctx, id, mark.ID)
		if err != nil {
			t.Fatalf("pass: %v", err)
		}
		if mark.Clear() {
			t.Fatalf("released before the sweep came past")
		}
	}
	// Passing twice is one pass: a rider crawling through traffic sends this
	// several times.
	if mark, err = e.svc.PassCorner(ctx, mid, mark.ID); err != nil {
		t.Fatalf("repeat pass: %v", err)
	}
	if len(mark.Passed) != 2 {
		t.Fatalf("want 2 passers, got %d", len(mark.Passed))
	}

	mark, err = e.svc.PassCorner(ctx, sweep, mark.ID)
	if err != nil {
		t.Fatalf("sweep pass: %v", err)
	}
	if !mark.Clear() || mark.ReleasedBy == nil || *mark.ReleasedBy != domain.ReleaseBySweep {
		t.Fatalf("want released by sweep, got %v / %v", mark.ReleasedAt, mark.ReleasedBy)
	}
}

func TestCornerMarkReleasesOnEveryoneWithoutSweep(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, marker, other := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)
	rideID := e.ride(t, owner, marker, other)

	mark, err := e.svc.MarkCorner(ctx, marker, rideID, 41.0, 29.0)
	if err != nil {
		t.Fatalf("mark: %v", err)
	}
	if mark.HasSweep || mark.Expected != 2 {
		t.Fatalf("want no sweep and 2 expected, got %v / %d", mark.HasSweep, mark.Expected)
	}
	// The marker is never one of the riders it waits for; counting their own
	// pass would release the junction the moment it was dropped.
	_, err = e.svc.PassCorner(ctx, marker, mark.ID)
	wantReason(t, err, domain.ErrConflict, domain.ReasonMarkOwnPass)

	if mark, err = e.svc.PassCorner(ctx, owner, mark.ID); err != nil || mark.Clear() {
		t.Fatalf("released one rider early: %v %v", mark.ReleasedAt, err)
	}
	mark, err = e.svc.PassCorner(ctx, other, mark.ID)
	if err != nil {
		t.Fatalf("pass: %v", err)
	}
	if !mark.Clear() || *mark.ReleasedBy != domain.ReleaseByAll {
		t.Fatalf("want released by all, got %v", mark.ReleasedBy)
	}
}

func TestCornerMarkManualRelease(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, marker, ghost := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)
	rideID := e.ride(t, owner, marker, ghost)

	mark, err := e.svc.MarkCorner(ctx, marker, rideID, 41.0, 29.0)
	if err != nil {
		t.Fatalf("mark: %v", err)
	}
	// A rider who is not the marker, the owner or the leader cannot let the
	// junction go on the marker's behalf.
	_, err = e.svc.ReleaseCorner(ctx, ghost, mark.ID)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonLeaderOnly)

	released, err := e.svc.ReleaseCorner(ctx, marker, mark.ID)
	if err != nil {
		t.Fatalf("release: %v", err)
	}
	if *released.ReleasedBy != domain.ReleaseByManual {
		t.Fatalf("want manual, got %v", *released.ReleasedBy)
	}
	_, err = e.svc.ReleaseCorner(ctx, marker, mark.ID)
	wantReason(t, err, domain.ErrConflict, domain.ReasonMarkClosed)

	open, err := e.svc.OpenMarks(ctx, owner, rideID)
	if err != nil || len(open) != 0 {
		t.Fatalf("want no open marks, got %d (%v)", len(open), err)
	}
}

func TestCheckInAndSignalGuards(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	owner, rider, outsider := testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool), testdb.NewUser(t, e.pool)
	rideID := e.ride(t, owner, rider)

	lat, lng := 41.0, 29.0
	members, err := e.svc.CheckIn(ctx, rider, rideID, &lat, &lng)
	if err != nil {
		t.Fatalf("check in: %v", err)
	}
	for _, m := range members {
		if m.UserID != rider {
			continue
		}
		if m.CheckedInAt == nil || m.CheckinLat == nil || *m.CheckinLat != lat {
			t.Fatalf("check-in not recorded: %+v", m)
		}
	}
	// Half a fix is no fix: the rider is here, there is simply no ETA.
	if members, err = e.svc.CheckIn(ctx, owner, rideID, &lat, nil); err != nil {
		t.Fatalf("check in without lng: %v", err)
	}
	for _, m := range members {
		if m.UserID == owner && (m.CheckedInAt == nil || m.CheckinLat != nil) {
			t.Fatalf("partial fix stored: %+v", m)
		}
	}

	_, err = e.svc.CheckIn(ctx, outsider, rideID, nil, nil)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonNotMember)

	if err := e.svc.Signal(ctx, rider, rideID, domain.SignalRest); err != nil {
		t.Fatalf("signal: %v", err)
	}
	err = e.svc.Signal(ctx, rider, rideID, "wheelie")
	wantReason(t, err, domain.ErrInvalid, domain.ReasonSignalKind)
	err = e.svc.Signal(ctx, outsider, rideID, domain.SignalWait)
	wantReason(t, err, domain.ErrForbidden, domain.ReasonNotMember)
}
