package history

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/testdb"
)

// endedRide writes a finished ride straight to the tables History reads, so
// these tests exercise the plan gates rather than the whole ride lifecycle.
func endedRide(t *testing.T, pool *pgxpool.Pool, userID uuid.UUID, endedAt time.Time) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	q := sqlcdb.New(pool)
	suffix := uuid.NewString()

	r, err := q.CreateRide(ctx, sqlcdb.CreateRideParams{
		ID:          uuid.New(),
		Code:        strings.ToUpper(suffix[:6]),
		OwnerID:     userID,
		Title:       "Test ride",
		Visibility:  domain.VisibilityPublic,
		InviteToken: suffix,
	})
	if err != nil {
		t.Fatalf("create ride: %v", err)
	}
	if _, err := q.AddRideMember(ctx, sqlcdb.AddRideMemberParams{
		RideID: r.ID, UserID: userID, Role: domain.RoleOwner,
	}); err != nil {
		t.Fatalf("add member: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`UPDATE rides SET status = 'ended', started_at = $2, ended_at = $3 WHERE id = $1`,
		r.ID, endedAt.Add(-time.Hour), endedAt); err != nil {
		t.Fatalf("end ride: %v", err)
	}
	if err := q.UpsertRideSession(ctx, sqlcdb.UpsertRideSessionParams{
		RideID: r.ID, UserID: userID,
		StartedAt: endedAt.Add(-time.Hour), EndedAt: &endedAt,
		DistanceM: 42000, DurationS: 3600,
	}); err != nil {
		t.Fatalf("session: %v", err)
	}
	points, _ := json.Marshal([]location.TrackPoint{
		{Lat: 41.0082, Lng: 28.9784, At: endedAt.Add(-time.Hour)},
		{Lat: 41.0200, Lng: 29.0100, At: endedAt},
	})
	if err := q.UpsertRideRoute(ctx, sqlcdb.UpsertRideRouteParams{
		RideID: r.ID, Points: points, DistanceM: 42000,
	}); err != nil {
		t.Fatalf("route: %v", err)
	}
	return r.ID
}

func TestFreeRidersKeepAWindowOfHistory(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(pool, location.New(testdb.Redis(t)), nil)
	ctx := context.Background()

	rider := testdb.NewUser(t, pool)
	recent := endedRide(t, pool, rider, time.Now().Add(-2*24*time.Hour))
	old := endedRide(t, pool, rider, time.Now().Add(-90*24*time.Hour))

	list, err := svc.List(ctx, rider, 100, 0)
	if err != nil {
		t.Fatal(err)
	}
	ids := map[uuid.UUID]bool{}
	for _, item := range list {
		ids[item.Ride.ID] = true
	}
	if !ids[recent] {
		t.Fatal("a ride from this week is missing")
	}
	if ids[old] {
		t.Fatal("a free rider was shown a ride from three months ago")
	}

	// The old one is not just hidden from the list, it is refused by id.
	_, err = svc.Get(ctx, rider, old)
	if domain.ReasonOf(err) != domain.ReasonHistoryTooOld {
		t.Fatalf("get old ride: %v, want history_too_old", err)
	}
	if _, err := svc.Get(ctx, rider, recent); err != nil {
		t.Fatalf("get recent ride: %v", err)
	}
}

func TestStatsAndGPXAreProOnly(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(pool, location.New(testdb.Redis(t)), nil)
	ctx := context.Background()

	free := testdb.NewUser(t, pool)
	rideID := endedRide(t, pool, free, time.Now().Add(-24*time.Hour))

	if _, err := svc.Stats(ctx, free); domain.ReasonOf(err) != domain.ReasonProRequired {
		t.Fatalf("stats for a free rider: %v", err)
	}
	if _, _, err := svc.GPX(ctx, free, rideID); domain.ReasonOf(err) != domain.ReasonProRequired {
		t.Fatalf("gpx for a free rider: %v", err)
	}

	pro := testdb.NewProUser(t, pool)
	proRide := endedRide(t, pool, pro, time.Now().Add(-200*24*time.Hour))

	stats, err := svc.Stats(ctx, pro)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Rides != 1 || stats.DistanceM != 42000 || stats.LongestM != 42000 {
		t.Fatalf("stats = %+v, want one 42 km ride", stats)
	}

	// Pro also lifts the window: a ride from six months ago still opens.
	if _, err := svc.Get(ctx, pro, proRide); err != nil {
		t.Fatalf("pro rider cannot read an old ride: %v", err)
	}

	body, name, err := svc.GPX(ctx, pro, proRide)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(body, `<gpx version="1.1"`) || strings.Count(body, "<trkpt") != 2 {
		t.Fatalf("gpx body does not look like a two-point track:\n%s", body)
	}
	if !strings.HasSuffix(name, ".gpx") || strings.ContainsAny(name, ` "/`) {
		t.Fatalf("filename %q is not safe for a download header", name)
	}
}
