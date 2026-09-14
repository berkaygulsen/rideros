package ride

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/history"
	"github.com/road-crew/api/internal/location"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

// Walks one ride end to end: fixes are rejected until the ride is live and the
// caller is a member, an SOS with no coordinates falls back to the rider's last
// known fix, and ending the ride turns Redis state into permanent history.
func TestLiveRideLocationSOSAndHistory(t *testing.T) {
	pool := testdb.Pool(t)
	live := location.New(testdb.Redis(t))
	users := user.New(pool)
	hist := history.New(pool, live, nil)
	svc := New(Deps{
		Pool:        pool,
		Users:       users,
		Rooms:       &fakeRooms{},
		Live:        live,
		History:     hist,
		JoinBaseURL: "https://app.test",
	})
	ctx := context.Background()

	owner := testdb.NewUser(t, pool)
	rider := testdb.NewUser(t, pool)
	stranger := testdb.NewUser(t, pool)

	created, err := svc.Create(ctx, owner, CreateInput{Title: "live", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	rideID := created.Ride.ID
	t.Cleanup(func() { _ = live.Clear(ctx, rideID) })

	start := location.Point{Lat: 41.0000, Lng: 29.0000}
	if _, err := svc.PutLocation(ctx, owner, rideID, start); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("draft ride accepted a fix: %v", err)
	}

	if _, err := svc.Join(ctx, rider, rideID, JoinInput{}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Start(ctx, owner, rideID); err != nil {
		t.Fatal(err)
	}

	if _, err := svc.PutLocation(ctx, stranger, rideID, start); !errors.Is(err, domain.ErrForbidden) {
		t.Fatalf("non-member accepted a fix: %v", err)
	}

	mustPut(t, svc, rideID, owner, start)
	mustPut(t, svc, rideID, rider, location.Point{Lat: 41.0005, Lng: 29.0005})
	time.Sleep(location.MinInterval + 50*time.Millisecond)
	mustPut(t, svc, rideID, owner, location.Point{Lat: 41.0100, Lng: 29.0000})

	riders, err := svc.Locations(ctx, rider, rideID)
	if err != nil {
		t.Fatal(err)
	}
	if len(riders) != 2 {
		t.Fatalf("snapshot has %d riders, want 2", len(riders))
	}

	// No coordinates in the request: the server uses the last fix it stored.
	alert, err := svc.SOS(ctx, rider, rideID, SOSInput{Note: "down in the gravel"})
	if err != nil {
		t.Fatal(err)
	}
	if alert.Lat == nil || alert.Lng == nil {
		t.Fatalf("sos has no location, want the rider's last fix: %+v", alert)
	}
	if _, err := svc.SOS(ctx, rider, rideID, SOSInput{}); !errors.Is(err, domain.ErrRateLimited) ||
		domain.ReasonOf(err) != domain.ReasonSOSThrottled {
		t.Fatalf("second sos: %v, want throttled", err)
	}

	if _, err := svc.End(ctx, owner, rideID); err != nil {
		t.Fatal(err)
	}

	detail, err := hist.Get(ctx, rider, rideID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Sessions) != 2 {
		t.Fatalf("history has %d sessions, want 2", len(detail.Sessions))
	}
	if len(detail.Route) < 2 {
		t.Fatalf("history route has %d points, want the owner's track", len(detail.Route))
	}
	if detail.DistanceM < 1000 {
		t.Fatalf("route distance %d m, want ~1110 m", detail.DistanceM)
	}
	if len(detail.Events) != 1 || detail.Events[0].Type != domain.EventSOS {
		t.Fatalf("history events = %+v, want one sos", detail.Events)
	}

	left, err := live.Snapshot(ctx, rideID)
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 0 {
		t.Fatalf("redis still holds %d riders after end", len(left))
	}

	if _, err := hist.Get(ctx, stranger, rideID); !errors.Is(err, domain.ErrForbidden) {
		t.Fatalf("stranger read the history: %v", err)
	}
}

func mustPut(t *testing.T, svc *Service, rideID, userID uuid.UUID, p location.Point) {
	t.Helper()
	ok, err := svc.PutLocation(context.Background(), userID, rideID, p)
	if err != nil {
		t.Fatalf("put location: %v", err)
	}
	if !ok {
		t.Fatal("put location was throttled")
	}
}

func TestKickTransferAndRotate(t *testing.T) {
	pool := testdb.Pool(t)
	users := user.New(pool)
	svc := New(Deps{Pool: pool, Users: users, Rooms: &fakeRooms{}, JoinBaseURL: "https://app.test"})
	ctx := context.Background()

	owner := testdb.NewUser(t, pool)
	rider := testdb.NewUser(t, pool)

	created, err := svc.Create(ctx, owner, CreateInput{Title: "admin", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	rideID := created.Ride.ID
	if _, err := svc.Join(ctx, rider, rideID, JoinInput{}); err != nil {
		t.Fatal(err)
	}

	// Rotating invalidates the old code: joining with it is no longer allowed.
	oldCode := created.Ride.Code
	rotated, err := svc.RotateInvite(ctx, owner, rideID)
	if err != nil {
		t.Fatal(err)
	}
	if rotated.Code == oldCode || rotated.InviteToken == created.Ride.InviteToken {
		t.Fatalf("rotate kept the old invite: %+v", rotated)
	}
	if _, err := svc.RotateInvite(ctx, rider, rideID); !errors.Is(err, domain.ErrForbidden) {
		t.Fatalf("rider rotated the invite: %v", err)
	}

	// Handover: the new owner owns the ride, the old one stays as a rider.
	after, err := svc.TransferOwner(ctx, owner, rideID, rider)
	if err != nil {
		t.Fatal(err)
	}
	if after.Ride.OwnerID != rider {
		t.Fatalf("owner = %v, want %v", after.Ride.OwnerID, rider)
	}
	roles := map[uuid.UUID]string{}
	for _, m := range after.Members {
		roles[m.UserID] = m.Role
	}
	if roles[rider] != domain.RoleOwner || roles[owner] != domain.RoleRider {
		t.Fatalf("roles after transfer = %v", roles)
	}

	// The old owner is now an ordinary rider and can be kicked, for good.
	if _, err := svc.Kick(ctx, rider, rideID, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Join(ctx, owner, rideID, JoinInput{}); !errors.Is(err, domain.ErrForbidden) ||
		domain.ReasonOf(err) != domain.ReasonKicked {
		t.Fatalf("kicked rider rejoined: %v", err)
	}
}
