// Package testdb gives integration tests a migrated Postgres pool.
//
// Tests are skipped unless TEST_DATABASE_URL is set, e.g.
//
//	TEST_DATABASE_URL=postgres://rider:rider@localhost:5433/rider_test?sslmode=disable
//	TEST_REDIS_URL=redis://localhost:6379/1
//
// Tests never truncate: each one creates its own users and rides with fresh
// UUIDs, so packages can run in parallel against the same database.
package testdb

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"github.com/road-crew/api/internal/db"
	"github.com/road-crew/api/internal/db/sqlcdb"
)

var (
	migrateOnce sync.Once
	migrateErr  error
)

func Pool(t testing.TB) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping integration test")
	}
	migrateOnce.Do(func() { migrateErr = db.MigrateUp(url) })
	if migrateErr != nil {
		t.Fatalf("migrate: %v", migrateErr)
	}
	pool, err := pgxpool.New(context.Background(), url)
	if err != nil {
		t.Fatalf("pool: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// Redis gives live-state tests a client, skipping when TEST_REDIS_URL is unset.
// Keys are namespaced per ride UUID, so tests never collide and never flush.
func Redis(t testing.TB) *redis.Client {
	t.Helper()
	url := os.Getenv("TEST_REDIS_URL")
	if url == "" {
		t.Skip("TEST_REDIS_URL not set; skipping integration test")
	}
	opt, err := redis.ParseURL(url)
	if err != nil {
		t.Fatalf("redis url: %v", err)
	}
	rdb := redis.NewClient(opt)
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Fatalf("redis ping: %v", err)
	}
	t.Cleanup(func() { _ = rdb.Close() })
	return rdb
}

// NewUser inserts a user with a unique username and returns its id.
func NewUser(t testing.TB, pool *pgxpool.Pool) uuid.UUID {
	t.Helper()
	id := uuid.New()
	_, err := sqlcdb.New(pool).CreateUser(context.Background(), sqlcdb.CreateUserParams{
		ID:         id,
		Username:   "t_" + id.String()[:8] + id.String()[9:13],
		Locale:     "en",
		UnitSystem: "metric",
	})
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	return id
}

// SetPlan moves a rider onto a plan with no expiry.
func SetPlan(t testing.TB, pool *pgxpool.Pool, id uuid.UUID, plan string) {
	t.Helper()
	if _, err := sqlcdb.New(pool).SetUserPlan(context.Background(), sqlcdb.SetUserPlanParams{
		ID:   id,
		Plan: plan,
	}); err != nil {
		t.Fatalf("set plan: %v", err)
	}
}

// Lapse puts a rider on a plan that says Pro but ran out, which is what a
// finished trial looks like until the expiry webhook lands.
func Lapse(t testing.TB, pool *pgxpool.Pool, id uuid.UUID) {
	t.Helper()
	past := time.Now().Add(-time.Hour)
	if _, err := sqlcdb.New(pool).SetUserPlan(context.Background(), sqlcdb.SetUserPlanParams{
		ID:            id,
		Plan:          "pro",
		PlanExpiresAt: &past,
	}); err != nil {
		t.Fatalf("lapse plan: %v", err)
	}
}

// NewProUser is NewUser on the paid plan, for the gates that only open there.
func NewProUser(t testing.TB, pool *pgxpool.Pool) uuid.UUID {
	t.Helper()
	id := NewUser(t, pool)
	SetPlan(t, pool, id, "pro")
	return id
}
