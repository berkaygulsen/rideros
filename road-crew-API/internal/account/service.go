// Package account handles deleting a rider's account.
//
// App Store guideline 5.1.1(v) requires an app that creates accounts to offer
// deletion from inside the app, so this has to remove both the product data
// and the Supabase auth user.
package account

import (
	"context"
	"errors"
	"log/slog"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

// RoomCloser tears down a ride's voice room.
type RoomCloser interface {
	DeleteRoom(ctx context.Context, rideID uuid.UUID) error
}

type Service struct {
	pool  *pgxpool.Pool
	q     *sqlcdb.Queries
	rooms RoomCloser
	log   *slog.Logger
}

func New(pool *pgxpool.Pool, rooms RoomCloser, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{pool: pool, q: sqlcdb.New(pool), rooms: rooms, log: log}
}

// Delete removes the rider's profile, the rides they own, their membership in
// other people's rides and their Supabase auth user.
//
// The auth user lives in the same database (auth.users), so all of it commits
// or none of it does: a half-deleted account would leave someone able to sign
// in with no profile, or a profile nobody can reach.
func (s *Service) Delete(ctx context.Context, userID uuid.UUID) error {
	if _, err := s.q.GetUser(ctx, userID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.E(domain.ErrNotFound, domain.ReasonUserNotFound, "user")
		}
		return err
	}

	// Collected before the rides are gone; the rooms are closed after commit.
	liveRides, err := s.q.ListLiveRidesOwnedBy(ctx, userID)
	if err != nil {
		return err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.q.WithTx(tx)

	if err := q.DeleteRidesOwnedBy(ctx, userID); err != nil {
		return err
	}
	if err := q.DeleteMembershipsOfUser(ctx, userID); err != nil {
		return err
	}
	if err := q.DeleteSessionsOfUser(ctx, userID); err != nil {
		return err
	}
	// ride_events.user_id is nullable, so sqlc takes a pointer here.
	if err := q.DetachEventsOfUser(ctx, &userID); err != nil {
		return err
	}
	if err := q.DeleteUser(ctx, userID); err != nil {
		return err
	}

	// Raw SQL rather than sqlc: the auth schema is Supabase's, not ours, and is
	// absent from local test databases.
	var hasAuthUsers bool
	if err := tx.QueryRow(ctx, "SELECT to_regclass('auth.users') IS NOT NULL").Scan(&hasAuthUsers); err != nil {
		return err
	}
	if hasAuthUsers {
		if _, err := tx.Exec(ctx, "DELETE FROM auth.users WHERE id = $1", userID); err != nil {
			return err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}

	// The account is already gone; a room that survives is only noise.
	for _, rideID := range liveRides {
		if err := s.rooms.DeleteRoom(ctx, rideID); err != nil {
			s.log.WarnContext(ctx, "livekit delete room after account deletion", "ride_id", rideID, "err", err)
		}
	}
	return nil
}
