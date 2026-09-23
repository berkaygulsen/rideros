// Package history turns a finished ride's live Redis state into the permanent
// record: one session row per rider, one route for the ride, then cleanup.
package history

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strings"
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

type Stats struct {
	Rides     int
	DistanceM int64
	DurationS int64
	LongestM  int
	LongestS  int
}

type Detail struct {
	Ride      sqlcdb.Ride
	Sessions  []sqlcdb.ListRideSessionsRow
	Events    []sqlcdb.ListRideEventsRow
	Route     []location.TrackPoint
	DistanceM int
}

// Persist writes the ride summary and clears the live state.
//
// Safe to run twice: sessions and the route upsert, and the session write
// keeps the larger of the stored and incoming figures, so a replay after the
// live track is gone cannot reset a real ride to zero. Redis is cleared last,
// which leaves a failed run replayable for as long as the track lives.
//
// Nothing replays it today — End is the only caller and it runs once — so a
// failure here loses that ride's summary once the Redis keys expire. The log
// line it leaves behind is the only trail.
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
		start, end, duration := sessionWindow(ride, m, *rideEnd)
		if err := s.q.UpsertRideSession(ctx, sqlcdb.UpsertRideSessionParams{
			RideID:    rideID,
			UserID:    m.UserID,
			StartedAt: start,
			EndedAt:   &end,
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

// sessionWindow works out how much of a ride one rider actually rode. It
// starts when they joined a live ride rather than when the ride was created —
// someone who joined an hour in did not ride an hour — and ends when they
// left, if they left before the ride did.
func sessionWindow(ride sqlcdb.Ride, m sqlcdb.ListRideMembersRow, rideEnd time.Time) (time.Time, time.Time, int32) {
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
	if m.LeftAt != nil && m.LeftAt.Before(end) {
		end = *m.LeftAt
	}

	// A rider who joined after the ride ended rode none of it, and a clock
	// that disagrees with itself must not produce a negative ride.
	duration := int32(end.Sub(start).Seconds())
	if duration < 0 {
		duration = 0
	}
	return start, end, duration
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
	// Map iteration order is random, so a tie has to break on something
	// stable or the same ride would save a different rider's route each run.
	var best location.Track
	var bestID uuid.UUID
	for id, t := range tracks {
		switch {
		case len(t.Points) > len(best.Points):
			best, bestID = t, id
		case len(t.Points) == len(best.Points) && len(t.Points) > 0 && id.String() < bestID.String():
			best, bestID = t, id
		}
	}
	return best.Points, best.Distance
}

// entitled reports whether the rider's plan is currently Pro.
func (s *Service) entitled(ctx context.Context, userID uuid.UUID) (bool, error) {
	u, err := s.q.GetUser(ctx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, domain.E(domain.ErrNotFound, domain.ReasonUserNotFound, "user")
	}
	if err != nil {
		return false, err
	}
	return domain.IsPro(u.Plan, u.PlanExpiresAt, u.ProGrantUntil), nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, limit, offset int) ([]Summary, error) {
	if limit <= 0 || limit > maxLimit {
		limit = defaultLimit
	}
	if offset < 0 {
		offset = 0
	}
	pro, err := s.entitled(ctx, userID)
	if err != nil {
		return nil, err
	}
	// Free riders keep a window of history; Pro keeps all of it.
	var since *time.Time
	if !pro {
		cutoff := time.Now().Add(-domain.FreeHistoryWindow)
		since = &cutoff
	}
	rows, err := s.q.ListEndedRidesForUser(ctx, sqlcdb.ListEndedRidesForUserParams{
		UserID: userID,
		Limit:  int32(limit),
		Offset: int32(offset),
		Since:  since,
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

	pro, err := s.entitled(ctx, userID)
	if err != nil {
		return Detail{}, err
	}
	if !pro && ride.EndedAt != nil && time.Since(*ride.EndedAt) > domain.FreeHistoryWindow {
		return Detail{}, domain.E(domain.ErrForbidden, domain.ReasonHistoryTooOld,
			"older rides are kept on Pro")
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

// Stats is the rider's own totals across every ride they finished.
func (s *Service) Stats(ctx context.Context, userID uuid.UUID) (Stats, error) {
	pro, err := s.entitled(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	if !pro {
		return Stats{}, domain.E(domain.ErrForbidden, domain.ReasonProRequired,
			"riding statistics are a Pro feature")
	}
	row, err := s.q.GetRideStats(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	return Stats{
		Rides:     int(row.Rides),
		DistanceM: row.DistanceM,
		DurationS: row.DurationS,
		LongestM:  int(row.LongestM),
		LongestS:  int(row.LongestS),
	}, nil
}

// GPX renders a finished ride as a GPX 1.1 track, which is what every other
// motorcycle and mapping tool can read.
func (s *Service) GPX(ctx context.Context, userID, rideID uuid.UUID) (string, string, error) {
	pro, err := s.entitled(ctx, userID)
	if err != nil {
		return "", "", err
	}
	if !pro {
		return "", "", domain.E(domain.ErrForbidden, domain.ReasonProRequired,
			"GPX export is a Pro feature")
	}
	detail, err := s.Get(ctx, userID, rideID)
	if err != nil {
		return "", "", err
	}
	if len(detail.Route) == 0 {
		return "", "", domain.E(domain.ErrNotFound, domain.ReasonRideNotFound, "this ride has no recorded route")
	}

	var b strings.Builder
	b.WriteString(xml.Header)
	b.WriteString(`<gpx version="1.1" creator="Rider OS" xmlns="http://www.topografix.com/GPX/1/1">` + "\n")
	b.WriteString("  <metadata><name>" + escape(detail.Ride.Title) + "</name>")
	if detail.Ride.StartedAt != nil {
		b.WriteString("<time>" + detail.Ride.StartedAt.UTC().Format(time.RFC3339) + "</time>")
	}
	b.WriteString("</metadata>\n")
	b.WriteString("  <trk>\n    <name>" + escape(detail.Ride.Title) + "</name>\n    <trkseg>\n")
	for _, point := range detail.Route {
		fmt.Fprintf(&b, "      <trkpt lat=\"%.6f\" lon=\"%.6f\"><time>%s</time></trkpt>\n",
			point.Lat, point.Lng, point.At.UTC().Format(time.RFC3339))
	}
	b.WriteString("    </trkseg>\n  </trk>\n</gpx>\n")

	return b.String(), filename(detail.Ride.Title, detail.Ride.EndedAt), nil
}

func escape(v string) string {
	var b strings.Builder
	_ = xml.EscapeText(&b, []byte(v))
	return b.String()
}

// filename keeps only characters every filesystem and download header accepts.
func filename(title string, endedAt *time.Time) string {
	safe := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			return r
		case r == ' ':
			return '-'
		default:
			return -1
		}
	}, title)
	if safe == "" {
		safe = "ride"
	}
	stamp := time.Now()
	if endedAt != nil {
		stamp = *endedAt
	}
	return fmt.Sprintf("%s-%s.gpx", safe, stamp.UTC().Format("2006-01-02"))
}

func derefInt(v *int32) int {
	if v == nil {
		return 0
	}
	return int(*v)
}
