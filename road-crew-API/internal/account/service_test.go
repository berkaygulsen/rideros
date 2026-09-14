package account

import (
	"context"
	"errors"
	"log/slog"
	"testing"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
	"github.com/road-crew/api/internal/livekitx"
	"github.com/road-crew/api/internal/ride"
	"github.com/road-crew/api/internal/testdb"
	"github.com/road-crew/api/internal/user"
)

type fakeRooms struct{ deleted []uuid.UUID }

func (f *fakeRooms) EnsureRoom(context.Context, uuid.UUID) error { return nil }
func (f *fakeRooms) DeleteRoom(_ context.Context, rideID uuid.UUID) error {
	f.deleted = append(f.deleted, rideID)
	return nil
}
func (f *fakeRooms) RemoveParticipant(context.Context, uuid.UUID, uuid.UUID) error { return nil }
func (f *fakeRooms) CreateToken(r, u uuid.UUID, _ string) (livekitx.Token, error) {
	return livekitx.Token{}, nil
}

func TestDeleteAccount(t *testing.T) {
	pool := testdb.Pool(t)
	rooms := &fakeRooms{}
	users := user.New(pool)
	rides := ride.New(ride.Deps{Pool: pool, Users: users, Rooms: rooms, JoinBaseURL: "https://app.test", Log: slog.Default()})
	svc := New(pool, rooms, slog.Default())
	q := sqlcdb.New(pool)
	ctx := context.Background()

	leaver := testdb.NewUser(t, pool)
	host := testdb.NewUser(t, pool)

	// The rider owns a live ride and is a member of someone else's ride.
	own, err := rides.Create(ctx, leaver, ride.CreateInput{Title: "mine", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rides.Start(ctx, leaver, own.Ride.ID); err != nil {
		t.Fatal(err)
	}
	other, err := rides.Create(ctx, host, ride.CreateInput{Title: "theirs", Visibility: domain.VisibilityPublic})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rides.Join(ctx, leaver, other.Ride.ID, ride.JoinInput{}); err != nil {
		t.Fatal(err)
	}

	if err := svc.Delete(ctx, leaver); err != nil {
		t.Fatalf("delete: %v", err)
	}

	if _, err := users.Get(ctx, leaver); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("profile should be gone, got %v", err)
	}
	if _, err := q.GetRideByID(ctx, own.Ride.ID); err == nil {
		t.Fatal("the ride they owned should be gone")
	}
	if _, err := q.GetRideByID(ctx, other.Ride.ID); err != nil {
		t.Fatalf("someone else's ride must survive: %v", err)
	}
	members, err := q.ListRideMembers(ctx, other.Ride.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range members {
		if m.UserID == leaver {
			t.Fatal("membership in the other ride should be gone")
		}
	}
	if len(rooms.deleted) != 1 || rooms.deleted[0] != own.Ride.ID {
		t.Fatalf("the live ride's room should be closed, got %v", rooms.deleted)
	}

	// Deleting twice is a 404, not a 500.
	if err := svc.Delete(ctx, leaver); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("second delete: %v", err)
	}
}
