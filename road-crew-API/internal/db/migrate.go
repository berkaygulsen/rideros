package db

import (
	"errors"
	"fmt"
	"strings"

	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/road-crew/api/migrations"
)

// MigrateUp applies the embedded migrations.
//
// golang-migrate picks its driver from the URL scheme, and the default
// postgres:// driver is lib/pq, whose TLS setup stats ~/.postgresql using the
// passwd home directory (not $HOME). For a service user without a home that
// fails as "permission denied" and no connection is ever made. pgx5:// uses
// the same driver as the rest of the app and skips that lookup.
func MigrateUp(databaseURL string) error {
	databaseURL = toPgxScheme(databaseURL)
	src, err := iofs.New(migrations.SQL, ".")
	if err != nil {
		return fmt.Errorf("migrate source: %w", err)
	}

	m, err := migrate.NewWithSourceInstance("iofs", src, databaseURL)
	if err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	defer func() { _, _ = m.Close() }()

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return err
	}
	return nil
}

func toPgxScheme(databaseURL string) string {
	for _, prefix := range []string{"postgresql://", "postgres://"} {
		if rest, ok := strings.CutPrefix(databaseURL, prefix); ok {
			return "pgx5://" + rest
		}
	}
	return databaseURL
}
