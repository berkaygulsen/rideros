// Package testdb gives integration tests a migrated Postgres pool.
//
// Tests are skipped unless TEST_DATABASE_URL is set, e.g.
//
//	TEST_DATABASE_URL=postgres://rider:rider@localhost:5433/rider_test?sslmode=disable
//
// Tests never truncate: each one creates its own users and rides with fresh
// UUIDs, so packages can run in parallel against the same database.
package testdb

import (
	"context"
	"os"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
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
