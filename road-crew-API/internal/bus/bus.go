// Package bus is the Redis pub/sub that pushes live changes to connected
// clients: ride locations and events, and club posts and membership.
//
// Every message is a JSON object with a "type" field, so one WebSocket can
// carry every kind of change a screen cares about.
package bus

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

type Bus struct {
	rdb *redis.Client
}

func New(rdb *redis.Client) *Bus { return &Bus{rdb: rdb} }

// RideChannel carries one ride's locations, SOS and lifecycle.
func RideChannel(rideID uuid.UUID) string { return "ride:" + rideID.String() }

// ClubChannel carries one club's posts, pins and membership.
func ClubChannel(clubID uuid.UUID) string { return "club:" + clubID.String() }

// Publish sends one event. Callers treat failure as non-fatal: whatever the
// event describes is already committed, and clients resync when they reconnect.
func (b *Bus) Publish(ctx context.Context, channel, kind string, payload map[string]any) error {
	msg := map[string]any{"type": kind}
	for k, v := range payload {
		msg[k] = v
	}
	body, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	return b.rdb.Publish(ctx, channel, body).Err()
}

// Subscribe opens a subscription the caller is responsible for closing.
func (b *Bus) Subscribe(ctx context.Context, channel string) *redis.PubSub {
	return b.rdb.Subscribe(ctx, channel)
}
