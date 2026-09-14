// Package history turns a finished ride's live Redis state into the permanent
// record: one session row per rider, one route for the ride, then cleanup.
package history

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
)

const (
	defaultLimit = 30
	maxLimit     = 100
)

type Service struct {
	pool *pgxpool.Pool
	q    *sqlcdb.Queries
	live *location.Service
	log  *slog.Logger
}

func New(pool *pgxpool.Pool, live *location.Service, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{pool: pool, q: sqlcdb.New(pool), live: live, log: log}
}

type Summary struct {
	Ride      sqlcdb.Ride
	DistanceM int
	DurationS int
}

type Detail struct {
	Ride      sqlcdb.Ride
	Sessions  []sqlcdb.ListRideSessionsRow
	Events    []sqlcdb.ListRideEventsRow
	Route     []location.TrackPoint
	DistanceM int
}

// Persist writes the ride summary and clears the live state. It is idempotent:
// sessions and the route upsert, so a retry after a partial failure is safe.
func (s *Service) Persist(ctx context.Context, rideID uuid.UUID) error {
	ride, err := s.q.GetRideByID(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.E(domain.ErrNotFound, domain.ReasonRideNotFound, "ride")
	}
	if err != nil {
		return err
	}

	tracks, err := s.live.Tracks(ctx, rideID)
	if err != nil {
		return err
	}
	members, err := s.q.ListRideMembers(ctx, rideID)
	if err != nil {
		return err
	}

	rideEnd := ride.EndedAt
	if rideEnd == nil {
		now := time.Now()
		rideEnd = &now
	}

	for _, m := range members {
		if m.Status != domain.MemberJoined && m.Status != domain.MemberLeft {
			continue
		}
		// A rider's session starts when they joined a live ride, not when the
		// ride was created: someone who joined an hour in did not ride an hour.
		start := time.Time{}
		if ride.StartedAt != nil {
			start = *ride.StartedAt
		}
		if m.JoinedAt != nil && m.JoinedAt.After(start) {
			start = *m.JoinedAt
		}
		if start.IsZero() {
			start = ride.CreatedAt
		}
		end := rideEnd
		if m.LeftAt != nil && m.LeftAt.Before(*end) {
			end = m.LeftAt
		}

		duration := int32(end.Sub(start).Seconds())
		if duration < 0 {
			duration = 0
		}
		if err := s.q.UpsertRideSession(ctx, sqlcdb.UpsertRideSessionParams{
			RideID:    rideID,
			UserID:    m.UserID,
			StartedAt: start,
			EndedAt:   end,
			DistanceM: metres(tracks[m.UserID].Distance),
			DurationS: duration,
		}); err != nil {
			return err
		}
	}

	if route, distance := pickRoute(members, ride.OwnerID, tracks); len(route) > 0 {
		points, err := json.Marshal(route)
		if err != nil {
			return err
		}
		if err := s.q.UpsertRideRoute(ctx, sqlcdb.UpsertRideRouteParams{
			RideID:    rideID,
			Points:    points,
			DistanceM: metres(distance),
		}); err != nil {
			return err
		}
	}

	return s.live.Clear(ctx, rideID)
}

// pickRoute chooses the track that best represents the group: the leader's,
// then the owner's, then whoever recorded the most points.
func pickRoute(members []sqlcdb.ListRideMembersRow, ownerID uuid.UUID, tracks map[uuid.UUID]location.Track) ([]location.TrackPoint, int) {
	var leaderID *uuid.UUID
	for _, m := range members {
		if m.Role == domain.RoleLeader && m.Status == domain.MemberJoined {
			id := m.UserID
			leaderID = &id
			break
		}
	}
	for _, candidate := range []*uuid.UUID{leaderID, &ownerID} {
		if candidate == nil {
			continue
		}
		if t, ok := tracks[*candidate]; ok && len(t.Points) > 1 {
			return t.Points, t.Distance
		}
	}
	var best location.Track
	for _, t := range tracks {
		if len(t.Points) > len(best.Points) {
			best = t
		}
	}
	return best.Points, best.Distance
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, limit, offset int) ([]Summary, error) {
	if limit <= 0 || limit > maxLimit {
		limit = defaultLimit
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := s.q.ListEndedRidesForUser(ctx, sqlcdb.ListEndedRidesForUserParams{
		UserID: userID,
		Limit:  int32(limit),
		Offset: int32(offset),
	})
	if err != nil {
		return nil, err
	}
	out := make([]Summary, 0, len(rows))
	for _, row := range rows {
		out = append(out, Summary{
			Ride:      row.Ride,
			DistanceM: derefInt(row.DistanceM),
			DurationS: derefInt(row.DurationS),
		})
	}
	return out, nil
}

func (s *Service) Get(ctx context.Context, userID, rideID uuid.UUID) (Detail, error) {
	ride, err := s.q.GetRideByID(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Detail{}, domain.E(domain.ErrNotFound, domain.ReasonRideNotFound, "ride")
	}
	if err != nil {
		return Detail{}, err
	}
	// Riders who left still get to look back at the ride they were on.
	m, err := s.q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && m.Status != domain.MemberJoined && m.Status != domain.MemberLeft) {
		return Detail{}, domain.E(domain.ErrForbidden, domain.ReasonNotMember, "not a ride member")
	}
	if err != nil {
		return Detail{}, err
	}

	sessions, err := s.q.ListRideSessions(ctx, rideID)
	if err != nil {
		return Detail{}, err
	}
	events, err := s.q.ListRideEvents(ctx, rideID)
	if err != nil {
		return Detail{}, err
	}

	detail := Detail{Ride: ride, Sessions: sessions, Events: events}
	route, err := s.q.GetRideRoute(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return detail, nil
	}
	if err != nil {
		return Detail{}, err
	}
	detail.DistanceM = int(route.DistanceM)
	if len(route.Points) > 0 {
		if err := json.Unmarshal(route.Points, &detail.Route); err != nil {
			s.log.WarnContext(ctx, "decode ride route", "ride_id", rideID, "err", err)
		}
	}
	return detail, nil
}

// metres clamps a distance to what the int32 column can hold. A ride long
// enough to overflow it does not exist; a corrupted counter might.
func metres(v int) int32 {
	if v < 0 {
		return 0
	}
	if v > math.MaxInt32 {
		return math.MaxInt32
	}
	return int32(v)
}

func derefInt(v *int32) int {
	if v == nil {
		return 0
	}
	return int(*v)
}
