package history

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/location"
)

func at(min int) time.Time {
	return time.Date(2026, 9, 14, 9, min, 0, 0, time.UTC)
}

func ptr[T any](v T) *T { return &v }

func TestSessionWindow(t *testing.T) {
	ride := sqlcdb.Ride{
		CreatedAt: at(0),
		StartedAt: ptr(at(10)),
	}

	cases := []struct {
		name          string
		member        sqlcdb.ListRideMembersRow
		rideEnd       time.Time
		wantStart     time.Time
		wantEnd       time.Time
		wantDurationS int32
	}{
		{
			name:          "a rider who was there from the start rides the whole ride",
			member:        sqlcdb.ListRideMembersRow{JoinedAt: ptr(at(5))},
			rideEnd:       at(70),
			wantStart:     at(10), // the ride started at 10, not when they joined the lobby
			wantEnd:       at(70),
			wantDurationS: 3600,
		},
		{
			name:          "joining an hour in is not an hour of riding",
			member:        sqlcdb.ListRideMembersRow{JoinedAt: ptr(at(40))},
			rideEnd:       at(70),
			wantStart:     at(40),
			wantEnd:       at(70),
			wantDurationS: 1800,
		},
		{
			name:          "leaving early ends the session early",
			member:        sqlcdb.ListRideMembersRow{JoinedAt: ptr(at(10)), LeftAt: ptr(at(25))},
			rideEnd:       at(70),
			wantStart:     at(10),
			wantEnd:       at(25),
			wantDurationS: 900,
		},
		{
			name:          "leaving after the ride ended does not extend it",
			member:        sqlcdb.ListRideMembersRow{JoinedAt: ptr(at(10)), LeftAt: ptr(at(90))},
			rideEnd:       at(70),
			wantStart:     at(10),
			wantEnd:       at(70),
			wantDurationS: 3600,
		},
		{
			name:          "joining after the end is zero, never negative",
			member:        sqlcdb.ListRideMembersRow{JoinedAt: ptr(at(80))},
			rideEnd:       at(70),
			wantStart:     at(80),
			wantEnd:       at(70),
			wantDurationS: 0,
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			start, end, duration := sessionWindow(ride, c.member, c.rideEnd)
			if !start.Equal(c.wantStart) {
				t.Errorf("start = %v, want %v", start, c.wantStart)
			}
			if !end.Equal(c.wantEnd) {
				t.Errorf("end = %v, want %v", end, c.wantEnd)
			}
			if duration != c.wantDurationS {
				t.Errorf("duration = %d, want %d", duration, c.wantDurationS)
			}
		})
	}
}

func TestSessionWindowFallsBackToCreationWhenTheRideNeverStarted(t *testing.T) {
	ride := sqlcdb.Ride{CreatedAt: at(0)}
	start, _, _ := sessionWindow(ride, sqlcdb.ListRideMembersRow{}, at(30))
	if !start.Equal(at(0)) {
		t.Fatalf("start = %v, want the ride's creation time", start)
	}
}

func track(points int, distance int) location.Track {
	t := location.Track{Distance: distance}
	for i := 0; i < points; i++ {
		t.Points = append(t.Points, location.TrackPoint{Lat: float64(i), Lng: float64(i)})
	}
	return t
}

func TestPickRoutePrefersTheLeader(t *testing.T) {
	leader, owner := uuid.New(), uuid.New()
	members := []sqlcdb.ListRideMembersRow{
		{UserID: owner, Role: domain.RoleOwner, Status: domain.MemberJoined},
		{UserID: leader, Role: domain.RoleLeader, Status: domain.MemberJoined},
	}
	tracks := map[uuid.UUID]location.Track{
		leader: track(5, 1200),
		owner:  track(50, 9000), // longer, but the leader represents the group
	}

	_, distance := pickRoute(members, owner, tracks)
	if distance != 1200 {
		t.Fatalf("distance = %d, want the leader's 1200", distance)
	}
}

func TestPickRouteFallsBackToTheOwnerThenTheLongest(t *testing.T) {
	owner, rider := uuid.New(), uuid.New()
	members := []sqlcdb.ListRideMembersRow{
		{UserID: owner, Role: domain.RoleOwner, Status: domain.MemberJoined},
		{UserID: rider, Role: domain.RoleRider, Status: domain.MemberJoined},
	}

	// No leader: the owner's track wins when they have one.
	_, distance := pickRoute(members, owner, map[uuid.UUID]location.Track{
		owner: track(4, 800),
		rider: track(9, 3000),
	})
	if distance != 800 {
		t.Fatalf("distance = %d, want the owner's 800", distance)
	}

	// The owner's phone died before it recorded anything usable.
	_, distance = pickRoute(members, owner, map[uuid.UUID]location.Track{
		owner: track(1, 0),
		rider: track(9, 3000),
	})
	if distance != 3000 {
		t.Fatalf("distance = %d, want the longest track's 3000", distance)
	}
}

func TestPickRouteIsDeterministicWhenTracksTie(t *testing.T) {
	owner := uuid.New()
	members := []sqlcdb.ListRideMembersRow{{UserID: owner, Role: domain.RoleOwner, Status: domain.MemberJoined}}
	a := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	b := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	tracks := map[uuid.UUID]location.Track{
		a: track(6, 1000),
		b: track(6, 2000),
	}

	// Map order is random, so run it enough times to catch a wobble.
	first, _ := pickRoute(members, owner, tracks)
	for i := 0; i < 50; i++ {
		got, _ := pickRoute(members, owner, tracks)
		if len(got) != len(first) || got[0] != first[0] {
			t.Fatalf("pickRoute picked a different track on run %d", i)
		}
	}
}

func TestPickRouteIgnoresALeaderWhoLeft(t *testing.T) {
	leader, owner := uuid.New(), uuid.New()
	members := []sqlcdb.ListRideMembersRow{
		{UserID: leader, Role: domain.RoleLeader, Status: domain.MemberLeft},
		{UserID: owner, Role: domain.RoleOwner, Status: domain.MemberJoined},
	}
	tracks := map[uuid.UUID]location.Track{
		leader: track(5, 1200),
		owner:  track(5, 4400),
	}

	_, distance := pickRoute(members, owner, tracks)
	if distance != 4400 {
		t.Fatalf("distance = %d, want the owner's 4400", distance)
	}
}
