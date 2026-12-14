package safety

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
)

// hours renders an age as a Postgres interval literal. Whole hours, because
// nothing here is decided to the minute.
func hours(d time.Duration) string { return fmt.Sprintf("%d hours", int(d.Hours())) }

// The purge is a date in a WHERE clause, so the only thing worth testing is
// the edge: a row a day inside the window has to survive, and a row a day past
// it has to go. Both are checked in one pass, because a purge that deleted
// everything would pass a test that only looked at the old row.

func (e env) blackBoxAged(t *testing.T, user uuid.UUID, age time.Duration) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	err := e.pool.QueryRow(context.Background(),
		`INSERT INTO black_boxes (user_id, samples, created_at)
		 VALUES ($1, '[]'::jsonb, now() - $2::interval) RETURNING id`,
		user, hours(age)).Scan(&id)
	if err != nil {
		t.Fatalf("insert black box: %v", err)
	}
	return id
}

func (e env) exists(t *testing.T, table string, id uuid.UUID) bool {
	t.Helper()
	var n int
	// #nosec G201 -- table is a literal from this file, never input.
	if err := e.pool.QueryRow(context.Background(),
		`SELECT count(*)::int FROM `+table+` WHERE id = $1`, id).Scan(&n); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n > 0
}

func TestPurgeKeepsBlackBoxesUntilTwoYears(t *testing.T) {
	e := setup(t)
	rider := testdb.NewUser(t, e.pool)

	fresh := e.blackBoxAged(t, rider, domain.BlackBoxRetention-24*time.Hour)
	stale := e.blackBoxAged(t, rider, domain.BlackBoxRetention+24*time.Hour)

	e.svc.purge(context.Background())

	if !e.exists(t, "black_boxes", fresh) {
		t.Fatal("a recording inside the two years was deleted")
	}
	if e.exists(t, "black_boxes", stale) {
		t.Fatal("a recording past the two years survived")
	}
}

func TestPurgeDeletesApplicationsAfterSixMonths(t *testing.T) {
	e := setup(t)
	ctx := context.Background()

	apply := func(age time.Duration) uuid.UUID {
		t.Helper()
		var id uuid.UUID
		err := e.pool.QueryRow(ctx,
			`INSERT INTO applications (kind, category, name, email, created_at)
			 VALUES ('partner', 'tow', 'Test Applicant', 'a@example.test', now() - $1::interval)
			 RETURNING id`, hours(age)).Scan(&id)
		if err != nil {
			t.Fatalf("insert application: %v", err)
		}
		return id
	}

	fresh := apply(domain.ApplicationRetention - 24*time.Hour)
	stale := apply(domain.ApplicationRetention + 24*time.Hour)

	e.svc.purge(ctx)

	if !e.exists(t, "applications", fresh) {
		t.Fatal("an application inside the six months was deleted")
	}
	if e.exists(t, "applications", stale) {
		t.Fatal("an application past the six months survived")
	}
}
