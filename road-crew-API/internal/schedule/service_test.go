package schedule

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

func TestNextOccurrence(t *testing.T) {
	istanbul, err := time.LoadLocation("Europe/Istanbul")
	if err != nil {
		t.Skip("tzdata unavailable")
	}
	// Wednesday 12:00 local.
	now := time.Date(2026, 9, 16, 12, 0, 0, 0, istanbul)

	// Saturday 08:00 is three days out.
	got := NextOccurrence(now, int(time.Saturday), 8*60, istanbul)
	if got.Weekday() != time.Saturday || got.Day() != 19 || got.In(istanbul).Hour() != 8 {
		t.Fatalf("got %s, want Saturday the 19th at 08:00", got.In(istanbul))
	}

	// Today but already past: the next one is a week away, not today.
	got = NextOccurrence(now, int(time.Wednesday), 9*60, istanbul)
	if got.Day() != 23 {
		t.Fatalf("got %s, want next Wednesday", got.In(istanbul))
	}

	// Today and still ahead: today.
	got = NextOccurrence(now, int(time.Wednesday), 18*60, istanbul)
	if got.Day() != 16 {
		t.Fatalf("got %s, want later today", got.In(istanbul))
	}
}

func TestOnlyProKeepsARecurringRide(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(Deps{Pool: pool, Users: user.New(pool)})
	ctx := context.Background()

	in := CreateInput{
		Title:       "Cumartesi sabah turu",
		Weekday:     int(time.Saturday),
		MinuteOfDay: 8 * 60,
		Timezone:    "Europe/Istanbul",
	}

	_, err := svc.Create(ctx, testdb.NewUser(t, pool), in)
	if err == nil || domain.ReasonOf(err) != domain.ReasonProRequired {
		t.Fatalf("free rider kept a schedule: %v", err)
	}

	row, err := svc.Create(ctx, testdb.NewProUser(t, pool), in)
	if err != nil {
		t.Fatal(err)
	}
	if !row.Active || row.NextStartAt.Before(time.Now()) {
		t.Fatalf("schedule = %+v, want an active one starting in the future", row)
	}
	if row.NextStartAt.Weekday() != time.Saturday {
		t.Fatalf("next start is a %s, want Saturday", row.NextStartAt.Weekday())
	}
}

func TestScheduleRejectsHalfAClubTarget(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(Deps{Pool: pool, Users: user.New(pool)})
	ctx := context.Background()
	owner := testdb.NewProUser(t, pool)

	clubID := testdb.NewUser(t, pool) // any uuid; validation runs before lookup
	_, err := svc.Create(ctx, owner, CreateInput{
		Title:       "half",
		Weekday:     1,
		MinuteOfDay: 60,
		Timezone:    "UTC",
		ClubID:      &clubID,
	})
	if err == nil || domain.ReasonOf(err) != domain.ReasonInvalidField {
		t.Fatalf("accepted a club without a channel: %v", err)
	}
}

// A schedule set up during a trial must stop recurring when the trial does.
// It is skipped rather than switched off, so resubscribing needs no repair.
func TestScheduleSkipsOccurrencesWhileTheOwnerIsNotPro(t *testing.T) {
	pool := testdb.Pool(t)
	users := user.New(pool)
	rides := &countingRides{}
	svc := New(Deps{Pool: pool, Users: users, Rides: rides})
	ctx := context.Background()

	owner := testdb.NewProUser(t, pool)
	row, err := svc.Create(ctx, owner, CreateInput{
		Title:       "weekly",
		Weekday:     int(time.Now().Weekday()),
		MinuteOfDay: 0,
		Timezone:    "UTC",
	})
	if err != nil {
		t.Fatal(err)
	}

	// Due now, and the owner still has Pro.
	svc.createOccurrence(ctx, row, time.Now())
	if rides.created != 1 {
		t.Fatalf("created %d rides while on Pro, want 1", rides.created)
	}

	testdb.Lapse(t, pool, owner)
	svc.createOccurrence(ctx, row, time.Now())
	if rides.created != 1 {
		t.Fatalf("created %d rides after the plan lapsed, want no more", rides.created)
	}
}

type countingRides struct{ created int }

func (c *countingRides) Create(ctx context.Context, ownerID uuid.UUID, in ride.CreateInput) (ride.Detail, error) {
	c.created++
	return ride.Detail{Ride: sqlcdb.Ride{ID: uuid.New(), Title: in.Title}}, nil
}
