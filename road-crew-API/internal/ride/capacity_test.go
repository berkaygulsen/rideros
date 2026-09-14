package ride

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

// Ride size is the plan line the organiser feels before the engine starts.
// It follows the owner, never the rider: nobody pays for their own seat.
func TestRideCapacityFollowsTheOwnersPlan(t *testing.T) {
	pool := testdb.Pool(t)
	svc := New(Deps{Pool: pool, Users: user.New(pool), Rooms: &fakeRooms{}, JoinBaseURL: "https://app.test"})
	ctx := context.Background()

	free := testdb.NewUser(t, pool)
	created, err := svc.Create(ctx, free, CreateInput{Title: "small", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	if created.Capacity != domain.MaxRideMembersFree {
		t.Fatalf("capacity = %d, want the free limit %d", created.Capacity, domain.MaxRideMembersFree)
	}

	// The owner already holds a seat, so the free limit is reached after five
	// more riders join.
	var last uuid.UUID
	for i := 0; i < domain.MaxRideMembersFree-1; i++ {
		rider := testdb.NewUser(t, pool)
		if _, err := svc.Join(ctx, rider, created.Ride.ID, JoinInput{}); err != nil {
			t.Fatalf("rider %d: %v", i, err)
		}
		last = rider
	}
	_ = last

	overflow := testdb.NewUser(t, pool)
	_, err = svc.Join(ctx, overflow, created.Ride.ID, JoinInput{})
	wantReason(t, err, domain.ErrConflict, domain.ReasonRideFullFree)

	// The same ride run by a Pro organiser takes the whole group.
	pro := testdb.NewProUser(t, pool)
	big, err := svc.Create(ctx, pro, CreateInput{Title: "big", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	if big.Capacity != domain.MaxRideMembers {
		t.Fatalf("capacity = %d, want the Pro limit %d", big.Capacity, domain.MaxRideMembers)
	}
	for i := 0; i < domain.MaxRideMembersFree; i++ {
		if _, err := svc.Join(ctx, testdb.NewUser(t, pool), big.Ride.ID, JoinInput{}); err != nil {
			t.Fatalf("rider %d past the free limit: %v", i, err)
		}
	}
}
