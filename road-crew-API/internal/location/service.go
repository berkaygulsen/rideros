// Package location keeps live ride state in Redis: each rider's last fix, a
// downsampled track for history, and a per-ride pub/sub channel that carries
// both location deltas and ride events to connected clients.
package location

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"github.com/road-crew/api/internal/bus"
	"github.com/road-crew/api/internal/domain"
)

// Defaults chosen for a 2-hour group ride: 20 riders at 2 Hz.
const (
	// DefaultTTL outlives the longest ride we expect; End clears keys anyway.
	DefaultTTL = 8 * time.Hour
	// MinInterval throttles a single rider to ~2.5 Hz.
	MinInterval = 400 * time.Millisecond
	// OnlineWindow is how stale a fix may be before the rider reads as offline.
	OnlineWindow = 30 * time.Second
	// MaxClockSkew is how far a rider's own timestamp may sit from ours before
	// we stop believing it. A fix can legitimately be a few seconds old by the
	// time it arrives — queued while the phone had no signal — but a phone
	// whose clock is wrong would otherwise decide its own freshness.
	MaxClockSkew = 2 * time.Minute

	// Track downsampling, applied on write instead of at ride end.
	// ponytail: naive distance/time filter, swap for Douglas-Peucker if routes look jagged.
	trackMinMeters  = 20
	trackMinSeconds = 10
	// GPS jitter below this never counts as travelled distance.
	distanceFloorMeters = 5
	// A single ride's track is capped so a stuck client cannot fill Redis.
	maxTrackPoints = 20000
)

type Point struct {
	Lat      float64
	Lng      float64
	Heading  *float64
	Speed    *float64
	Accuracy *float64
	// Kilometres left in the tank, as the rider's own phone works it out from
	// their bike's tank, consumption and last fill. It rides along with the
	// fix rather than being fetched per rider because the group only ever
	// wants one number out of it -- the smallest one -- and asking twenty
	// phones for their garage would cost twenty round trips to learn it.
	//
	// Absent for every rider who has not filled in their bike's figures, and
	// for every rider on a build older than this field.
	RangeKM *float64
	At      time.Time
}

type RiderState struct {
	UserID   uuid.UUID `json:"user_id"`
	Lat      float64   `json:"lat"`
	Lng      float64   `json:"lng"`
	Heading  *float64  `json:"heading,omitempty"`
	Speed    *float64  `json:"speed,omitempty"`
	At       time.Time `json:"ts"`
	Online   bool      `json:"online"`
	Distance int       `json:"distance_m"`
	// Kilometres left in this rider's tank; absent when they have not told
	// the garage what their bike holds. The group's stop is decided by the
	// smallest of these.
	RangeKM *float64 `json:"range_km,omitempty"`
}

// TrackPoint is one stored breadcrumb.
type TrackPoint struct {
	Lat float64   `json:"lat"`
	Lng float64   `json:"lng"`
	At  time.Time `json:"ts"`
}

// Track is one rider's ride: their breadcrumbs and the distance they covered.
type Track struct {
	Points   []TrackPoint
	Distance int
}

type Service struct {
	rdb *redis.Client
	bus *bus.Bus
	ttl time.Duration
}

func New(rdb *redis.Client) *Service {
	return &Service{rdb: rdb, bus: bus.New(rdb), ttl: DefaultTTL}
}

// Channel is the pub/sub channel carrying one ride's locations and events.
func Channel(rideID uuid.UUID) string { return bus.RideChannel(rideID) }

func ridersKey(rideID uuid.UUID) string { return "ride:" + rideID.String() + ":riders" }

func riderKey(rideID, userID uuid.UUID) string {
	return "ride:" + rideID.String() + ":rider:" + userID.String()
}

func trackKey(rideID, userID uuid.UUID) string {
	return "ride:" + rideID.String() + ":track:" + userID.String()
}

func throttleKey(rideID, userID uuid.UUID) string {
	return "ride:" + rideID.String() + ":rate:" + userID.String()
}

// Validate rejects fixes that cannot be real before they reach Redis.
func (p Point) Validate() error {
	if math.IsNaN(p.Lat) || p.Lat < -90 || p.Lat > 90 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "lat")
	}
	if math.IsNaN(p.Lng) || p.Lng < -180 || p.Lng > 180 {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "lng")
	}
	if p.Heading != nil && (math.IsNaN(*p.Heading) || *p.Heading < 0 || *p.Heading >= 360) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "heading")
	}
	if p.Speed != nil && (math.IsNaN(*p.Speed) || *p.Speed < 0 || *p.Speed > 200) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "speed")
	}
	// Two thousand kilometres is past any motorcycle tank; anything beyond it
	// is a consumption figure entered as litres per kilometre.
	if p.RangeKM != nil && (math.IsNaN(*p.RangeKM) || *p.RangeKM < 0 || *p.RangeKM > 2000) {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "range_km")
	}
	return nil
}

// stampFor decides which clock a fix is filed under. Freshness is a
// server-side notion: Online is computed from this stamp, so a phone running
// fast would keep a rider who has stopped on the map, and one running slow
// would grey out a rider who is still there. A fix can legitimately be a few
// seconds old by the time it arrives, so the rider's own time is kept while it
// is close enough to ours to be useful, and dropped when it is not.
func stampFor(clientAt, now time.Time) time.Time {
	if clientAt.IsZero() || clientAt.Sub(now).Abs() > MaxClockSkew {
		return now
	}
	return clientAt
}

// Put records a fix and fans it out. It reports false when the rider is
// writing faster than MinInterval, which is not an error: the client keeps its
// own cadence and the server simply drops the extra points.
func (s *Service) Put(ctx context.Context, rideID, userID uuid.UUID, p Point) (bool, error) {
	if err := p.Validate(); err != nil {
		return false, err
	}
	p.At = stampFor(p.At, time.Now())

	ok, err := s.rdb.SetArgs(ctx, throttleKey(rideID, userID), 1, redis.SetArgs{
		Mode: "NX",
		TTL:  MinInterval,
	}).Result()
	if err != nil && !errors.Is(err, redis.Nil) {
		return false, err
	}
	if ok != "OK" {
		return false, nil
	}

	key := riderKey(rideID, userID)
	prev, err := s.rdb.HMGet(ctx, key, "lat", "lng", "t_lat", "t_lng", "t_ts", "dist").Result()
	if err != nil {
		return false, err
	}

	moved := 0.0
	if lat, lng, ok := coords(prev[0], prev[1]); ok {
		moved = haversine(lat, lng, p.Lat, p.Lng)
	}

	fields := []any{
		"lat", p.Lat,
		"lng", p.Lng,
		"ts", p.At.UnixMilli(),
	}
	fields = appendOptional(fields, "heading", p.Heading)
	fields = appendOptional(fields, "speed", p.Speed)
	fields = appendOptional(fields, "range", p.RangeKM)

	// A new breadcrumb once the rider has moved far enough or enough time has passed.
	appendTrack := true
	if lat, lng, ok := coords(prev[2], prev[3]); ok {
		elapsed := math.MaxFloat64
		if ms, ok := asFloat(prev[4]); ok {
			elapsed = p.At.Sub(time.UnixMilli(int64(ms))).Seconds()
		}
		appendTrack = haversine(lat, lng, p.Lat, p.Lng) >= trackMinMeters || elapsed >= trackMinSeconds
	}
	if appendTrack {
		fields = append(fields, "t_lat", p.Lat, "t_lng", p.Lng, "t_ts", p.At.UnixMilli())
	}

	pipe := s.rdb.TxPipeline()
	pipe.SAdd(ctx, ridersKey(rideID), userID.String())
	pipe.Expire(ctx, ridersKey(rideID), s.ttl)
	pipe.HSet(ctx, key, fields...)
	distance, _ := asFloat(prev[5])
	if moved >= distanceFloorMeters {
		pipe.HIncrByFloat(ctx, key, "dist", moved)
		distance += moved
	}
	pipe.Expire(ctx, key, s.ttl)
	if appendTrack {
		tk := trackKey(rideID, userID)
		pipe.RPush(ctx, tk, fmt.Sprintf("%.6f,%.6f,%d", p.Lat, p.Lng, p.At.UnixMilli()))
		pipe.LTrim(ctx, tk, -maxTrackPoints, -1)
		pipe.Expire(ctx, tk, s.ttl)
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return false, err
	}

	state := RiderState{
		UserID:  userID,
		Lat:     p.Lat,
		Lng:     p.Lng,
		Heading: p.Heading,
		Speed:   p.Speed,
		RangeKM: p.RangeKM,
		At:      p.At,
		Online:  true,
		// Without this every live update would reset the rider's odometer to
		// zero on clients, which only the snapshot had ever filled in.
		Distance: int(math.Round(distance)),
	}
	// Fan-out is best effort: the fix is already stored and snapshots will see it.
	_ = s.PublishEvent(ctx, rideID, "location", map[string]any{"rider": state})
	return true, nil
}

// Snapshot returns every rider who has reported at least one fix this ride.
func (s *Service) Snapshot(ctx context.Context, rideID uuid.UUID) ([]RiderState, error) {
	ids, err := s.rdb.SMembers(ctx, ridersKey(rideID)).Result()
	if err != nil {
		return nil, err
	}
	out := make([]RiderState, 0, len(ids))
	if len(ids) == 0 {
		return out, nil
	}

	pipe := s.rdb.Pipeline()
	cmds := make([]*redis.MapStringStringCmd, len(ids))
	for i, id := range ids {
		uid, err := uuid.Parse(id)
		if err != nil {
			continue
		}
		cmds[i] = pipe.HGetAll(ctx, riderKey(rideID, uid))
	}
	if _, err := pipe.Exec(ctx); err != nil && !errors.Is(err, redis.Nil) {
		return nil, err
	}

	now := time.Now()
	for i, cmd := range cmds {
		if cmd == nil {
			continue
		}
		uid, err := uuid.Parse(ids[i])
		if err != nil {
			continue
		}
		state, ok := riderFromHash(uid, cmd.Val(), now)
		if ok {
			out = append(out, state)
		}
	}
	return out, nil
}

// Tracks returns each rider's stored breadcrumbs, for the ride history write.
func (s *Service) Tracks(ctx context.Context, rideID uuid.UUID) (map[uuid.UUID]Track, error) {
	ids, err := s.rdb.SMembers(ctx, ridersKey(rideID)).Result()
	if err != nil {
		return nil, err
	}
	out := make(map[uuid.UUID]Track, len(ids))
	for _, id := range ids {
		uid, err := uuid.Parse(id)
		if err != nil {
			continue
		}
		raw, err := s.rdb.LRange(ctx, trackKey(rideID, uid), 0, -1).Result()
		if err != nil {
			return nil, err
		}
		dist, err := s.rdb.HGet(ctx, riderKey(rideID, uid), "dist").Float64()
		if err != nil && !errors.Is(err, redis.Nil) {
			return nil, err
		}
		points := make([]TrackPoint, 0, len(raw))
		for _, line := range raw {
			if tp, ok := parseTrackPoint(line); ok {
				points = append(points, tp)
			}
		}
		out[uid] = Track{Points: points, Distance: int(math.Round(dist))}
	}
	return out, nil
}

// Clear drops every key for a ride. Called once the ride has been persisted.
func (s *Service) Clear(ctx context.Context, rideID uuid.UUID) error {
	ids, err := s.rdb.SMembers(ctx, ridersKey(rideID)).Result()
	if err != nil {
		return err
	}
	keys := make([]string, 0, len(ids)*3+1)
	keys = append(keys, ridersKey(rideID))
	for _, id := range ids {
		uid, err := uuid.Parse(id)
		if err != nil {
			continue
		}
		keys = append(keys, riderKey(rideID, uid), trackKey(rideID, uid), throttleKey(rideID, uid))
	}
	return s.rdb.Del(ctx, keys...).Err()
}

// Get returns one rider's last known fix.
func (s *Service) Get(ctx context.Context, rideID, userID uuid.UUID) (RiderState, bool, error) {
	h, err := s.rdb.HGetAll(ctx, riderKey(rideID, userID)).Result()
	if err != nil {
		return RiderState{}, false, err
	}
	state, ok := riderFromHash(userID, h, time.Now())
	return state, ok, nil
}

// Allow is a one-shot rate limiter shared by every endpoint that needs one:
// it returns true the first time a key is seen inside window, false after.
func (s *Service) Allow(ctx context.Context, key string, window time.Duration) (bool, error) {
	res, err := s.rdb.SetArgs(ctx, "rl:"+key, 1, redis.SetArgs{Mode: "NX", TTL: window}).Result()
	if err != nil && !errors.Is(err, redis.Nil) {
		return false, err
	}
	return res == "OK", nil
}

// PublishEvent broadcasts one message to everyone watching the ride.
func (s *Service) PublishEvent(ctx context.Context, rideID uuid.UUID, kind string, payload map[string]any) error {
	return s.bus.Publish(ctx, Channel(rideID), kind, payload)
}

// Subscribe opens a pub/sub subscription for one ride. The caller closes it.
func (s *Service) Subscribe(ctx context.Context, rideID uuid.UUID) *redis.PubSub {
	return s.bus.Subscribe(ctx, Channel(rideID))
}

func riderFromHash(uid uuid.UUID, h map[string]string, now time.Time) (RiderState, bool) {
	lat, okLat := parseFloat(h["lat"])
	lng, okLng := parseFloat(h["lng"])
	if !okLat || !okLng {
		return RiderState{}, false
	}
	state := RiderState{UserID: uid, Lat: lat, Lng: lng}
	if ms, ok := parseFloat(h["ts"]); ok {
		state.At = time.UnixMilli(int64(ms))
		state.Online = now.Sub(state.At) < OnlineWindow
	}
	if v, ok := parseFloat(h["heading"]); ok {
		state.Heading = &v
	}
	if v, ok := parseFloat(h["speed"]); ok {
		state.Speed = &v
	}
	if v, ok := parseFloat(h["range"]); ok {
		state.RangeKM = &v
	}
	if v, ok := parseFloat(h["dist"]); ok {
		state.Distance = int(math.Round(v))
	}
	return state, true
}

func parseTrackPoint(line string) (TrackPoint, bool) {
	var lat, lng float64
	var ms int64
	if _, err := fmt.Sscanf(line, "%f,%f,%d", &lat, &lng, &ms); err != nil {
		return TrackPoint{}, false
	}
	return TrackPoint{Lat: lat, Lng: lng, At: time.UnixMilli(ms)}, true
}

func appendOptional(fields []any, name string, v *float64) []any {
	if v == nil {
		return fields
	}
	return append(fields, name, *v)
}

func coords(latRaw, lngRaw any) (float64, float64, bool) {
	lat, okLat := asFloat(latRaw)
	lng, okLng := asFloat(lngRaw)
	return lat, lng, okLat && okLng
}

func asFloat(v any) (float64, bool) {
	s, ok := v.(string)
	if !ok {
		return 0, false
	}
	return parseFloat(s)
}

func parseFloat(s string) (float64, bool) {
	if s == "" {
		return 0, false
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, false
	}
	return f, true
}

const earthRadiusMeters = 6371000

// haversine returns the great-circle distance in metres.
func haversine(lat1, lng1, lat2, lng2 float64) float64 {
	rad := math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLng := (lng2 - lng1) * rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadiusMeters * math.Asin(math.Min(1, math.Sqrt(a)))
}
