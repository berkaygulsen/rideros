package garage

import (
	"context"
	"errors"
	"testing"
	"time"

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

func (e env) bike(t *testing.T, owner uuid.UUID, km int64) Detail {
	t.Helper()
	d, err := e.svc.Create(context.Background(), owner, CreateInput{
		Name: "test", Make: "Honda", Model: "NC750X", OdometerM: km * 1000,
	})
	if err != nil {
		t.Fatalf("create bike: %v", err)
	}
	return d
}

// endedRide fakes what history.Persist leaves behind: an ended ride with one
// session per rider carrying the distance they covered.
func (e env) endedRide(t *testing.T, rider uuid.UUID, distanceM int32) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	id := uuid.New()
	if _, err := e.q.CreateRide(ctx, sqlcdb.CreateRideParams{
		ID:          id,
		Code:        id.String()[:8],
		OwnerID:     rider,
		Title:       "test",
		Visibility:  domain.VisibilitySolo,
		InviteToken: id.String(),
	}); err != nil {
		t.Fatalf("create ride: %v", err)
	}
	ended := time.Now()
	if err := e.q.UpsertRideSession(ctx, sqlcdb.UpsertRideSessionParams{
		RideID:    id,
		UserID:    rider,
		StartedAt: ended.Add(-time.Hour),
		EndedAt:   &ended,
		DistanceM: distanceM,
		DurationS: 3600,
	}); err != nil {
		t.Fatalf("session: %v", err)
	}
	return id
}

// The point of the whole feature: the rider never types a kilometre. Ending a
// ride moves its distance onto the active bike -- and only once, because End
// is the kind of thing that gets retried.
func TestFinishedRideMovesTheOdometerExactlyOnce(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	bike := e.bike(t, rider, 10_000)

	rideID := e.endedRide(t, rider, 42_000)
	if err := e.svc.ApplyRide(ctx, rideID); err != nil {
		t.Fatal(err)
	}
	after, err := e.svc.Get(ctx, rider, bike.Bike.ID)
	if err != nil {
		t.Fatal(err)
	}
	if after.Bike.OdometerM != 10_042_000 {
		t.Fatalf("odometer = %d, want 10042000", after.Bike.OdometerM)
	}
	if after.Bike.LastRiddenAt == nil {
		t.Fatal("a ride that just ended left the bike with no last_ridden_at")
	}

	// A replay -- a retried End, a second worker -- must not count it twice.
	if err := e.svc.ApplyRide(ctx, rideID); err != nil {
		t.Fatal(err)
	}
	twice, err := e.svc.Get(ctx, rider, bike.Bike.ID)
	if err != nil {
		t.Fatal(err)
	}
	if twice.Bike.OdometerM != 10_042_000 {
		t.Fatalf("replayed ride counted twice: odometer = %d", twice.Bike.OdometerM)
	}
}

// Kilometres go to the bike that is active, not to the rest of the garage.
func TestOnlyTheActiveBikeTakesTheKilometres(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	first := e.bike(t, rider, 1_000)  // active: it was added first
	second := e.bike(t, rider, 2_000) // idle in the garage

	if _, err := e.svc.SetActive(ctx, rider, second.Bike.ID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ApplyRide(ctx, e.endedRide(t, rider, 5_000)); err != nil {
		t.Fatal(err)
	}

	a, _ := e.svc.Get(ctx, rider, first.Bike.ID)
	b, _ := e.svc.Get(ctx, rider, second.Bike.ID)
	if a.Bike.OdometerM != 1_000_000 {
		t.Fatalf("the parked bike moved: %d", a.Bike.OdometerM)
	}
	if b.Bike.OdometerM != 2_005_000 {
		t.Fatalf("active bike = %d, want 2005000", b.Bike.OdometerM)
	}
	if a.Bike.Active {
		t.Fatal("two bikes are active at once")
	}
}

// A new bike starts with the three kilometre reminders, counted from the
// odometer it was added with rather than from zero.
func TestDefaultRemindersStartFromTodaysOdometer(t *testing.T) {
	e := setup(t)
	rider := testdb.NewUser(t, e.pool)
	d := e.bike(t, rider, 40_000)

	if len(d.Reminders) != len(domain.DefaultReminders) {
		t.Fatalf("got %d default reminders, want %d", len(d.Reminders), len(domain.DefaultReminders))
	}
	for _, r := range d.Reminders {
		if r.LastDoneM == nil || *r.LastDoneM != 40_000_000 {
			t.Fatalf("%s starts from %v, want the bike's 40000 km", r.Kind, r.LastDoneM)
		}
	}
}

// "Done" is the reset: the counter restarts from today, and the money and the
// photo land in the expense book in the same tap.
func TestDoneResetsTheCounterAndRecordsTheCost(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	d := e.bike(t, rider, 5_000)

	// Ride far enough that the chain is overdue, then have it done.
	if err := e.svc.ApplyRide(ctx, e.endedRide(t, rider, 600_000)); err != nil {
		t.Fatal(err)
	}
	var chain uuid.UUID
	for _, r := range d.Reminders {
		if r.Kind == domain.ReminderChain {
			chain = r.ID
		}
	}
	photo := "https://example.test/invoice.jpg"
	after, err := e.svc.CompleteReminder(ctx, rider, chain, CompleteInput{
		AmountMinor: 25_000, // 250 lira
		PhotoURL:    &photo,
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range after.Reminders {
		if r.ID != chain {
			continue
		}
		if r.LastDoneM == nil || *r.LastDoneM != 5_600_000 {
			t.Fatalf("chain restarted at %v, want the current 5600 km", r.LastDoneM)
		}
		if r.LastDoneAt == nil {
			t.Fatal("a service that was just done has no date")
		}
	}
	if len(after.Expenses) != 1 || after.Expenses[0].AmountMinor != 25_000 {
		t.Fatalf("expense book = %+v, want one entry of 25000", after.Expenses)
	}
	if after.TotalMinor != 25_000 {
		t.Fatalf("total = %d, want 25000", after.TotalMinor)
	}
	// The odometer at the time is what makes the logbook readable later.
	if after.Expenses[0].OdometerM == nil || *after.Expenses[0].OdometerM != 5_600_000 {
		t.Fatalf("expense odometer = %v, want 5600000", after.Expenses[0].OdometerM)
	}
}

// A reminder with neither a distance nor a date is not a reminder.
func TestReminderNeedsAnAxis(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	d := e.bike(t, rider, 0)

	_, err := e.svc.AddReminder(ctx, rider, d.Bike.ID, ReminderInput{Kind: domain.ReminderMTV})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonReminderAxis)

	due := time.Now().Add(30 * 24 * time.Hour)
	_, err = e.svc.AddReminder(ctx, rider, d.Bike.ID, ReminderInput{Kind: "not_a_kind", DueAt: &due})
	wantReason(t, err, domain.ErrInvalid, domain.ReasonReminderKind)
}

// A date-based item -- muayene, sigorta, MTV -- is what actually costs money
// here, and it has to survive the round trip without a kilometre in sight.
func TestDateOnlyReminderSurvives(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	d := e.bike(t, rider, 0)

	due := time.Now().Add(45 * 24 * time.Hour).Truncate(time.Second)
	days := 365
	after, err := e.svc.AddReminder(ctx, rider, d.Bike.ID, ReminderInput{
		Kind:         domain.ReminderInspection,
		DueAt:        &due,
		IntervalDays: &days,
	})
	if err != nil {
		t.Fatal(err)
	}
	var found *sqlcdb.BikeReminder
	for i, r := range after.Reminders {
		if r.Kind == domain.ReminderInspection {
			found = &after.Reminders[i]
		}
	}
	if found == nil {
		t.Fatal("the inspection reminder did not come back")
	}
	if found.IntervalM != nil {
		t.Fatalf("a date reminder gained a distance: %v", found.IntervalM)
	}
	if found.DueAt == nil || !found.DueAt.Truncate(time.Second).Equal(due.UTC().Truncate(time.Second)) {
		t.Fatalf("due = %v, want %v", found.DueAt, due)
	}

	// Doing it rolls the date forward by its own interval rather than leaving
	// it in the past, which is what makes next year's muayene appear.
	rolled, err := e.svc.CompleteReminder(ctx, rider, found.ID, CompleteInput{})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rolled.Reminders {
		if r.ID != found.ID {
			continue
		}
		if r.DueAt == nil || !r.DueAt.After(time.Now().Add(360*24*time.Hour)) {
			t.Fatalf("due did not roll a year forward: %v", r.DueAt)
		}
	}
	// Nothing was spent, so nothing was written to the expense book.
	if len(rolled.Expenses) != 0 {
		t.Fatalf("a free service wrote %d expenses", len(rolled.Expenses))
	}
}

// Someone else's bike is a bike that does not exist, on every route into it.
func TestAnotherRidersGarageIsInvisible(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	mine := testdb.NewUser(t, e.pool)
	theirs := testdb.NewUser(t, e.pool)
	d := e.bike(t, mine, 100)

	_, err := e.svc.Get(ctx, theirs, d.Bike.ID)
	wantReason(t, err, domain.ErrNotFound, domain.ReasonBikeNotFound)

	_, err = e.svc.SetParking(ctx, theirs, d.Bike.ID, 41, 29)
	wantReason(t, err, domain.ErrNotFound, domain.ReasonBikeNotFound)

	wantReason(t, e.svc.Delete(ctx, theirs, d.Bike.ID), domain.ErrNotFound, domain.ReasonBikeNotFound)

	_, err = e.svc.UpdateReminder(ctx, theirs, d.Reminders[0].ID, ReminderPatch{})
	wantReason(t, err, domain.ErrNotFound, domain.ReasonReminderNotFound)
}

// A plateless bike is an ordinary bike: off-road, newly bought, still in
// transfer. Nothing about the garage may require a plate.
func TestPlateIsOptionalAndNormalised(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)

	d, err := e.svc.Create(ctx, rider, CreateInput{Name: "kırmızı"})
	if err != nil {
		t.Fatalf("a bike with no plate was refused: %v", err)
	}
	if d.Bike.Plate != nil {
		t.Fatalf("plate = %v, want none", d.Bike.Plate)
	}

	messy := "  34 abc   123 "
	patched, err := e.svc.Update(ctx, rider, d.Bike.ID, UpdateInput{
		Plate: domain.Optional[string]{Set: true, Value: &messy},
	})
	if err != nil {
		t.Fatal(err)
	}
	if patched.Bike.Plate == nil || *patched.Bike.Plate != "34 ABC 123" {
		t.Fatalf("plate = %v, want \"34 ABC 123\"", patched.Bike.Plate)
	}

	// And it can go away again: a sold bike's plate leaves with the bike.
	cleared, err := e.svc.Update(ctx, rider, d.Bike.ID, UpdateInput{
		Plate: domain.Optional[string]{Set: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cleared.Bike.Plate != nil {
		t.Fatalf("plate = %v, want it cleared", cleared.Bike.Plate)
	}
}

// Parking is the last thing a ride does, and the map is the only reason it
// exists, so it has to come back as coordinates.
func TestParkingIsRemembered(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	rider := testdb.NewUser(t, e.pool)
	d := e.bike(t, rider, 0)

	parked, err := e.svc.SetParking(ctx, rider, d.Bike.ID, 41.0082, 28.9784)
	if err != nil {
		t.Fatal(err)
	}
	if parked.Bike.ParkedLat == nil || parked.Bike.ParkedAt == nil {
		t.Fatal("the bike was parked nowhere")
	}
	if _, err := e.svc.SetParking(ctx, rider, d.Bike.ID, 91, 0); err == nil {
		t.Fatal("a latitude off the planet was accepted")
	}
}
