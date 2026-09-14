package schedule

import (
	"context"
	"testing"
	"time"

	"github.com/road-crew/api/internal/domain"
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
