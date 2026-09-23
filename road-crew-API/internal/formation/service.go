// Package formation is the group staying a group.
//
// Everything a solo rider needs already works. This is the other half of the
// promise: twenty-five people leaving the same petrol station and arriving at
// the same çay bahçesi, with nobody sitting at a junction wondering whether
// the others turned left.
//
// Four things live here, and three of them are the same idea at different
// moments of a ride.
//
//   - The roll call, before the engines start. Who is here, who is on their
//     way, who has not said. It is four columns on ride_members rather than a
//     table of its own, because it is one row per rider per ride and that is
//     exactly what ride_members already is.
//
//   - Duties, while it runs. Lead, sweep, marker. Not roles: the owner of a
//     ride is very often its sweep. One holder each, enforced by a unique
//     index, because two riders both believing they are the sweep is worse
//     than having no sweep at all.
//
//   - Corner marking, at every junction. One rider stops and holds it until
//     the last one is past. The counting is the part that does not work in a
//     group of twenty-five, and it is the part a phone is good at.
//
//   - Signals. "I need to stop", "wait for me", "rolling again". One tap,
//     nothing stored, straight out on the ride's live channel.
//
// What is deliberately not here: the decision that somebody has fallen off
// the back of the group. Every client already receives every rider's fix on
// the ride socket, so every phone can already see the whole formation, and a
// phone deciding it locally costs no request, no push and no server state --
// and, more to the point, the rider who is dropping back learns it from their
// own screen rather than after a round trip through Istanbul.
package formation

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
)

// Deps are the collaborators. Live is optional the way it is everywhere else
// in this codebase: without it a duty is still assigned and a junction still
// counted, the group just does not hear about it until the next poll -- which
// is what unit tests want and what a degraded server should do rather than
// refuse the write.
type Deps struct {
	Pool *pgxpool.Pool
	Live *location.Service
	Log  *slog.Logger
}

type Service struct {
	pool *pgxpool.Pool
	q    *sqlcdb.Queries
	live *location.Service
	log  *slog.Logger
}

func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	return &Service{pool: d.Pool, q: sqlcdb.New(d.Pool), live: d.Live, log: d.Log}
}

// broadcast puts an event on the ride's live channel. Best effort by design:
// the state change it describes is already committed.
func (s *Service) broadcast(ctx context.Context, rideID uuid.UUID, kind string, payload map[string]any) {
	if s.live == nil {
		return
	}
	if err := s.live.PublishEvent(ctx, rideID, kind, payload); err != nil {
		s.log.WarnContext(ctx, "broadcast", "ride_id", rideID, "type", kind, "err", err)
	}
}

var (
	errRideNotFound = domain.E(domain.ErrNotFound, domain.ReasonRideNotFound, "ride")
	errNotMember    = domain.E(domain.ErrForbidden, domain.ReasonNotMember, "not a ride member")
	errMarkNotFound = domain.E(domain.ErrNotFound, domain.ReasonMarkNotFound, "corner mark")
	errMarkClosed   = domain.E(domain.ErrConflict, domain.ReasonMarkClosed, "corner mark already released")
)

// member loads the ride and the caller's membership of it in one place, so
// every entry point below can assert exactly what it needs and no more. The
// roll call runs on a draft ride; everything else needs it live.
func (s *Service) member(ctx context.Context, q *sqlcdb.Queries, userID, rideID uuid.UUID) (sqlcdb.Ride, sqlcdb.RideMember, error) {
	ride, err := q.GetRideByID(ctx, rideID)
	if errors.Is(err, pgx.ErrNoRows) {
		return sqlcdb.Ride{}, sqlcdb.RideMember{}, errRideNotFound
	}
	if err != nil {
		return sqlcdb.Ride{}, sqlcdb.RideMember{}, err
	}
	m, err := q.GetRideMember(ctx, sqlcdb.GetRideMemberParams{RideID: rideID, UserID: userID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && m.Status != domain.MemberJoined) {
		return sqlcdb.Ride{}, sqlcdb.RideMember{}, errNotMember
	}
	if err != nil {
		return sqlcdb.Ride{}, sqlcdb.RideMember{}, err
	}
	return ride, m, nil
}

func (s *Service) liveMember(ctx context.Context, q *sqlcdb.Queries, userID, rideID uuid.UUID) (sqlcdb.RideMember, error) {
	ride, m, err := s.member(ctx, q, userID, rideID)
	if err != nil {
		return sqlcdb.RideMember{}, err
	}
	if ride.Status != domain.StatusLive {
		return sqlcdb.RideMember{}, domain.E(domain.ErrConflict, domain.ReasonRideNotLive, "ride is not live")
	}
	return m, nil
}

// --- duties ---------------------------------------------------------------

// SetDuty hands a duty to a rider, or takes it back when duty is nil.
//
// The leader assigns, not only the owner: duties are handed out at the
// roadside by whoever is running the ride that day, and on a club ride that
// is very often not the person whose phone created it.
//
// Reassignment clears the previous holder in the same transaction rather than
// asking the caller to do it in two requests, because the state in between --
// a group with no sweep -- is the one state this whole phase exists to avoid.
func (s *Service) SetDuty(ctx context.Context, actorID, rideID, targetID uuid.UUID, duty *string) ([]sqlcdb.ListRideMembersRow, error) {
	if duty != nil && !domain.ValidDuty(*duty) {
		return nil, domain.E(domain.ErrInvalid, domain.ReasonDutyInvalid, "duty")
	}

	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		ride, actor, err := s.member(ctx, q, actorID, rideID)
		if err != nil {
			return err
		}
		if ride.OwnerID != actorID && actor.Role != domain.RoleLeader {
			return domain.E(domain.ErrForbidden, domain.ReasonLeaderOnly, "owner or leader only")
		}
		if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
			return domain.E(domain.ErrConflict, domain.ReasonRideClosed, "ride is closed")
		}
		if duty != nil {
			if err := q.ClearRideDuty(ctx, sqlcdb.ClearRideDutyParams{RideID: rideID, Duty: duty}); err != nil {
				return err
			}
		}
		_, err = q.SetMemberDuty(ctx, sqlcdb.SetMemberDutyParams{
			RideID: rideID,
			UserID: targetID,
			Duty:   duty,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.E(domain.ErrNotFound, domain.ReasonMembershipNotFound, "membership")
		}
		return err
	})
	if err != nil {
		return nil, err
	}

	s.broadcast(ctx, rideID, "duty", map[string]any{"user_id": targetID, "duty": duty})
	return s.q.ListRideMembers(ctx, rideID)
}

// --- roll call ------------------------------------------------------------

// CheckIn is a rider saying they are at the meeting point, optionally with
// where they said it from.
//
// The position is the interesting half. A leader with twelve riders wants to
// know not "who has tapped a button" but "how long do I wait", and that is
// the distance from whoever is still on their way -- which nobody can send
// once the ride is live, because location sharing does not start until then.
// So the roll call carries its own one-off fix.
//
// It is allowed before the ride starts, which is the only moment it is worth
// anything, and deliberately still allowed after: a rider who turns up late
// to a ride that has already left presses the same button.
func (s *Service) CheckIn(ctx context.Context, userID, rideID uuid.UUID, lat, lng *float64) ([]sqlcdb.ListRideMembersRow, error) {
	if lat != nil && lng != nil {
		if err := (location.Point{Lat: *lat, Lng: *lng}).Validate(); err != nil {
			return nil, err
		}
	} else {
		// Half a fix is not a fix. A rider who declined location still checks
		// in; they simply arrive with no ETA beside their name.
		lat, lng = nil, nil
	}

	ride, _, err := s.member(ctx, s.q, userID, rideID)
	if err != nil {
		return nil, err
	}
	if ride.Status == domain.StatusEnded || ride.Status == domain.StatusCancelled {
		return nil, domain.E(domain.ErrConflict, domain.ReasonRideClosed, "ride is closed")
	}
	if _, err := s.q.CheckInRideMember(ctx, sqlcdb.CheckInRideMemberParams{
		RideID: rideID,
		UserID: userID,
		Lat:    lat,
		Lng:    lng,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.E(domain.ErrNotFound, domain.ReasonMembershipNotFound, "membership")
		}
		return nil, err
	}
	s.broadcast(ctx, rideID, "checkin", map[string]any{"user_id": userID, "lat": lat, "lng": lng})
	return s.q.ListRideMembers(ctx, rideID)
}

// --- signals --------------------------------------------------------------

// Signal shouts one word at the group. Nothing is stored; see domain.Signal*.
func (s *Service) Signal(ctx context.Context, userID, rideID uuid.UUID, kind string) error {
	if !domain.ValidGroupSignal(kind) {
		return domain.E(domain.ErrInvalid, domain.ReasonSignalKind, "kind")
	}
	if _, err := s.liveMember(ctx, s.q, userID, rideID); err != nil {
		return err
	}
	s.broadcast(ctx, rideID, "signal", map[string]any{
		"user_id": userID,
		"kind":    kind,
		"at":      time.Now().UTC(),
	})
	return nil
}

// --- corner marking -------------------------------------------------------

// Mark is a junction somebody is holding, and how far through it the group is.
type Mark struct {
	ID       uuid.UUID
	RideID   uuid.UUID
	MarkerID uuid.UUID
	Lat      float64
	Lng      float64
	// Everyone counted past, oldest first. The marker is never in this list.
	Passed []uuid.UUID
	// How many riders are expected past: every joined member except the one
	// holding the junction.
	Expected int
	// Whether the rider carrying the sweep duty is among Passed. This is the
	// answer to the only question the marker is actually asking.
	SweepPassed bool
	// Whether a sweep has been named at all. Without one the mark falls back
	// to counting everybody, which is weaker and the app says so.
	HasSweep   bool
	ReleasedAt *time.Time
	ReleasedBy *string
	CreatedAt  time.Time
}

// Clear reports whether the marker may ride on.
func (m Mark) Clear() bool { return m.ReleasedAt != nil }

// MarkCorner starts holding a junction, or returns the one this rider is
// already holding.
//
// Idempotent on purpose: the button is pressed with a glove at a roadside and
// a second press means "did that work", not "hold two junctions".
func (s *Service) MarkCorner(ctx context.Context, userID, rideID uuid.UUID, lat, lng float64) (Mark, error) {
	if err := (location.Point{Lat: lat, Lng: lng}).Validate(); err != nil {
		return Mark{}, err
	}
	if _, err := s.liveMember(ctx, s.q, userID, rideID); err != nil {
		return Mark{}, err
	}

	row, err := s.q.GetOpenCornerMarkFor(ctx, sqlcdb.GetOpenCornerMarkForParams{
		RideID:   rideID,
		MarkerID: userID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		row, err = s.q.CreateCornerMark(ctx, sqlcdb.CreateCornerMarkParams{
			RideID:   rideID,
			MarkerID: userID,
			Lat:      lat,
			Lng:      lng,
		})
	}
	if err != nil {
		return Mark{}, err
	}

	mark, err := s.hydrate(ctx, s.q, row)
	if err != nil {
		return Mark{}, err
	}
	s.broadcast(ctx, rideID, "corner_mark", mark.payload())
	return mark, nil
}

// PassCorner records that this rider has gone past the junction, and releases
// the mark when that was the last rider worth waiting for.
//
// Called by each rider's own phone off its own GPS. That is the whole design:
// the server never watches the location stream for proximity, because twenty
// riders at two hertz is forty geo-comparisons a second per open mark, and
// the phones are already doing the comparison anyway to draw the thing.
//
// ponytail: a rider whose app is dead never reports passing, so the count can
// stall. That is why the sweep is what releases the mark rather than the
// count reaching Expected, and why the marker keeps a manual release. The
// upgrade path, if stalls turn out to be common, is the server folding in the
// last known fix from Redis when it releases -- same rule, better evidence.
func (s *Service) PassCorner(ctx context.Context, userID, markID uuid.UUID) (Mark, error) {
	var mark Mark
	err := s.inTx(ctx, func(q *sqlcdb.Queries) error {
		row, err := q.GetCornerMarkForUpdate(ctx, markID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errMarkNotFound
		}
		if err != nil {
			return err
		}
		if _, err := s.liveMember(ctx, q, userID, row.RideID); err != nil {
			return err
		}
		if row.MarkerID == userID {
			return domain.E(domain.ErrConflict, domain.ReasonMarkOwnPass, "the marker cannot pass their own mark")
		}
		if row.ReleasedAt != nil {
			// Not an error: a rider arriving after the sweep is still past
			// the junction, and telling their phone off for it helps nobody.
			mark, err = s.hydrate(ctx, q, row)
			return err
		}
		if err := q.AddCornerMarkPass(ctx, sqlcdb.AddCornerMarkPassParams{
			MarkID: markID,
			UserID: userID,
		}); err != nil {
			return err
		}
		if mark, err = s.hydrate(ctx, q, row); err != nil {
			return err
		}
		reason := releaseReason(mark)
		if reason == nil {
			return nil
		}
		released, err := q.ReleaseCornerMark(ctx, sqlcdb.ReleaseCornerMarkParams{
			ID:         markID,
			ReleasedBy: reason,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil // somebody else released it between the lock and here
		}
		if err != nil {
			return err
		}
		mark.ReleasedAt, mark.ReleasedBy = released.ReleasedAt, released.ReleasedBy
		return nil
	})
	if err != nil {
		return Mark{}, err
	}
	s.broadcast(ctx, mark.RideID, "corner_mark", mark.payload())
	return mark, nil
}

// releaseReason is the rule the whole feature turns on: a junction is clear
// when the sweep is past it. Without a named sweep it falls back to everyone,
// which is what a group of six does and is why naming one matters more the
// bigger the group gets.
func releaseReason(m Mark) *string {
	switch {
	case m.HasSweep && m.SweepPassed:
		reason := domain.ReleaseBySweep
		return &reason
	case !m.HasSweep && len(m.Passed) >= m.Expected && m.Expected > 0:
		reason := domain.ReleaseByAll
		return &reason
	default:
		return nil
	}
}

// ReleaseCorner is the marker giving up and riding on.
//
// It exists because the alternative is a rider sitting at a junction forever
// because one member of the group went home without telling anyone. The app
// records that this one was released by hand, and says so, because a mark the
// sweep rode past means the group is whole and this one does not.
func (s *Service) ReleaseCorner(ctx context.Context, userID, markID uuid.UUID) (Mark, error) {
	row, err := s.q.GetCornerMark(ctx, markID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Mark{}, errMarkNotFound
	}
	if err != nil {
		return Mark{}, err
	}
	if _, err := s.liveMember(ctx, s.q, userID, row.RideID); err != nil {
		return Mark{}, err
	}
	// The marker, or whoever is running the ride -- a leader who can see the
	// group is back together should not have to ask the marker to tap.
	if row.MarkerID != userID {
		ride, actor, err := s.member(ctx, s.q, userID, row.RideID)
		if err != nil {
			return Mark{}, err
		}
		if ride.OwnerID != userID && actor.Role != domain.RoleLeader {
			return Mark{}, domain.E(domain.ErrForbidden, domain.ReasonLeaderOnly, "marker, owner or leader only")
		}
	}

	reason := domain.ReleaseByManual
	released, err := s.q.ReleaseCornerMark(ctx, sqlcdb.ReleaseCornerMarkParams{ID: markID, ReleasedBy: &reason})
	if errors.Is(err, pgx.ErrNoRows) {
		return Mark{}, errMarkClosed
	}
	if err != nil {
		return Mark{}, err
	}
	mark, err := s.hydrate(ctx, s.q, released)
	if err != nil {
		return Mark{}, err
	}
	s.broadcast(ctx, mark.RideID, "corner_mark", mark.payload())
	return mark, nil
}

// OpenMarks is what a phone asks for when it reconnects: the junctions being
// held right now. Everything after that arrives on the socket.
func (s *Service) OpenMarks(ctx context.Context, userID, rideID uuid.UUID) ([]Mark, error) {
	if _, err := s.liveMember(ctx, s.q, userID, rideID); err != nil {
		return nil, err
	}
	rows, err := s.q.ListOpenCornerMarks(ctx, rideID)
	if err != nil {
		return nil, err
	}
	marks := make([]Mark, 0, len(rows))
	for _, row := range rows {
		mark, err := s.hydrate(ctx, s.q, row)
		if err != nil {
			return nil, err
		}
		marks = append(marks, mark)
	}
	return marks, nil
}

// hydrate fills in the counts a bare corner_marks row does not carry.
func (s *Service) hydrate(ctx context.Context, q *sqlcdb.Queries, row sqlcdb.CornerMark) (Mark, error) {
	passed, err := q.ListCornerMarkPassers(ctx, row.ID)
	if err != nil {
		return Mark{}, err
	}
	members, err := q.ListJoinedMembers(ctx, row.RideID)
	if err != nil {
		return Mark{}, err
	}

	mark := Mark{
		ID:         row.ID,
		RideID:     row.RideID,
		MarkerID:   row.MarkerID,
		Lat:        row.Lat,
		Lng:        row.Lng,
		Passed:     passed,
		ReleasedAt: row.ReleasedAt,
		ReleasedBy: row.ReleasedBy,
		CreatedAt:  row.CreatedAt,
	}

	var sweepID *uuid.UUID
	for _, m := range members {
		if m.UserID != row.MarkerID {
			mark.Expected++
		}
		if m.Duty != nil && *m.Duty == domain.DutySweep {
			id := m.UserID
			sweepID = &id
		}
	}
	// A sweep who is also the marker is no sweep for this junction: they are
	// standing at it, not behind the group.
	mark.HasSweep = sweepID != nil && *sweepID != row.MarkerID
	if mark.HasSweep {
		for _, id := range passed {
			if id == *sweepID {
				mark.SweepPassed = true
				break
			}
		}
	}
	return mark, nil
}

func (m Mark) payload() map[string]any {
	passed := make([]string, 0, len(m.Passed))
	for _, id := range m.Passed {
		passed = append(passed, id.String())
	}
	return map[string]any{
		"id":           m.ID,
		"ride_id":      m.RideID,
		"marker_id":    m.MarkerID,
		"lat":          m.Lat,
		"lng":          m.Lng,
		"passed":       passed,
		"expected":     m.Expected,
		"sweep_passed": m.SweepPassed,
		"has_sweep":    m.HasSweep,
		"released_at":  m.ReleasedAt,
		"released_by":  m.ReleasedBy,
		"created_at":   m.CreatedAt,
	}
}

func (s *Service) inTx(ctx context.Context, fn func(q *sqlcdb.Queries) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(sqlcdb.New(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
