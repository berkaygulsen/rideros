package livekitx

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/livekit/protocol/livekit"
)

// Runs against a real LiveKit server when TEST_LIVEKIT_URL is set, e.g.
// TEST_LIVEKIT_URL=ws://localhost:7880 (docker compose, devkey/secret).
func TestRoomLifecycle(t *testing.T) {
	url := os.Getenv("TEST_LIVEKIT_URL")
	if url == "" {
		t.Skip("TEST_LIVEKIT_URL not set; skipping LiveKit integration test")
	}
	httpURL := "http" + url[len("ws"):]
	c := New(httpURL, url, "devkey", "secret", time.Minute, RoomOptions{
		EmptyTimeout:     10 * time.Minute,
		DepartureTimeout: 5 * time.Minute,
		MaxParticipants:  20,
	})
	ctx := context.Background()
	rideID := uuid.New()

	if err := c.EnsureRoom(ctx, rideID); err != nil {
		t.Fatal(err)
	}
	if err := c.EnsureRoom(ctx, rideID); err != nil {
		t.Fatalf("EnsureRoom must be idempotent: %v", err)
	}

	res, err := c.rooms.ListRooms(ctx, &livekit.ListRoomsRequest{Names: []string{RoomName(rideID)}})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Rooms) != 1 {
		t.Fatalf("rooms = %d", len(res.Rooms))
	}
	room := res.Rooms[0]
	if room.EmptyTimeout != 600 || room.DepartureTimeout != 300 || room.MaxParticipants != 20 {
		t.Fatalf("room settings = empty %d departure %d max %d", room.EmptyTimeout, room.DepartureTimeout, room.MaxParticipants)
	}

	if err := c.RemoveParticipant(ctx, rideID, uuid.New()); err != nil {
		t.Fatalf("removing an absent participant must not fail: %v", err)
	}
	if err := c.DeleteRoom(ctx, rideID); err != nil {
		t.Fatal(err)
	}
	if err := c.DeleteRoom(ctx, rideID); err != nil {
		t.Fatalf("deleting a missing room must not fail: %v", err)
	}
}
