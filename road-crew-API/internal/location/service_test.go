package location

import (
	"context"
	"math"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/road-crew/api/internal/testdb"
)

func TestHaversine(t *testing.T) {
	// Taksim to Kadıköy, roughly 5.5 km across the Bosphorus.
	got := haversine(41.0370, 28.9850, 40.9900, 29.0270)
	if math.Abs(got-6100) > 700 {
		t.Fatalf("distance %.0f m, want ~6100 m", got)
	}
	if d := haversine(41, 29, 41, 29); d != 0 {
		t.Fatalf("same point: %v, want 0", d)
	}
}

func TestPutAccumulatesAndThrottles(t *testing.T) {
	svc := New(testdb.Redis(t))
	ctx := context.Background()
	rideID, userID := uuid.New(), uuid.New()
	t.Cleanup(func() { _ = svc.Clear(ctx, rideID) })

	base := time.Now()
	first := Point{Lat: 41.0000, Lng: 29.0000, At: base}
	if ok, err := svc.Put(ctx, rideID, userID, first); err != nil || !ok {
		t.Fatalf("first put: ok=%v err=%v", ok, err)
	}

	// Same rider again inside MinInterval: dropped, not an error.
	if ok, err := svc.Put(ctx, rideID, userID, first); err != nil || ok {
		t.Fatalf("throttled put: ok=%v err=%v", ok, err)
	}

	time.Sleep(MinInterval + 50*time.Millisecond)
	// ~1.1 km north, well past both the distance floor and the track filter.
	second := Point{Lat: 41.0100, Lng: 29.0000, At: base.Add(30 * time.Second)}
	if ok, err := svc.Put(ctx, rideID, userID, second); err != nil || !ok {
		t.Fatalf("second put: ok=%v err=%v", ok, err)
	}

	riders, err := svc.Snapshot(ctx, rideID)
	if err != nil {
		t.Fatal(err)
	}
	if len(riders) != 1 {
		t.Fatalf("snapshot has %d riders, want 1", len(riders))
	}
	if riders[0].Lat != second.Lat || !riders[0].Online {
		t.Fatalf("snapshot = %+v, want the second fix and online", riders[0])
	}
	if riders[0].Distance < 1000 || riders[0].Distance > 1200 {
		t.Fatalf("distance %d m, want ~1110 m", riders[0].Distance)
	}

	tracks, err := svc.Tracks(ctx, rideID)
	if err != nil {
		t.Fatal(err)
	}
	if got := len(tracks[userID].Points); got != 2 {
		t.Fatalf("track has %d points, want 2", got)
	}

	if err := svc.Clear(ctx, rideID); err != nil {
		t.Fatal(err)
	}
	riders, err = svc.Snapshot(ctx, rideID)
	if err != nil || len(riders) != 0 {
		t.Fatalf("after clear: %d riders, err %v", len(riders), err)
	}
}

func TestPutRejectsImpossibleFixes(t *testing.T) {
	svc := New(testdb.Redis(t))
	ctx := context.Background()
	rideID, userID := uuid.New(), uuid.New()
	t.Cleanup(func() { _ = svc.Clear(ctx, rideID) })

	for name, p := range map[string]Point{
		"lat":     {Lat: 91, Lng: 29},
		"lng":     {Lat: 41, Lng: 181},
		"heading": {Lat: 41, Lng: 29, Heading: ptr(360.0)},
		"speed":   {Lat: 41, Lng: 29, Speed: ptr(-1.0)},
	} {
		if _, err := svc.Put(ctx, rideID, userID, p); err == nil {
			t.Fatalf("%s: accepted an impossible fix", name)
		}
	}
}

func TestAllowRateLimits(t *testing.T) {
	svc := New(testdb.Redis(t))
	ctx := context.Background()
	key := "test:" + uuid.NewString()

	if ok, err := svc.Allow(ctx, key, time.Second); err != nil || !ok {
		t.Fatalf("first call: ok=%v err=%v", ok, err)
	}
	if ok, err := svc.Allow(ctx, key, time.Second); err != nil || ok {
		t.Fatalf("second call: ok=%v err=%v, want blocked", ok, err)
	}
}

func ptr[T any](v T) *T { return &v }
