package livekitx

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/livekit/protocol/auth"
	"github.com/livekit/protocol/livekit"
	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/twitchtv/twirp"
)

func RoomName(rideID uuid.UUID) string {
	return "ride:" + rideID.String()
}

// RoomOptions are applied when the API creates a ride room. Run LiveKit with
// room.auto_create=false so rooms exist only while the API says a ride is live.
type RoomOptions struct {
	// EmptyTimeout closes a room nobody joined. The voice token endpoint
	// recreates it on demand, so this only reclaims idle rooms.
	EmptyTimeout time.Duration
	// DepartureTimeout keeps the room open after the last rider drops, so a
	// whole group losing signal in a tunnel can reconnect to the same room.
	DepartureTimeout time.Duration
	MaxParticipants  int
}

type Client struct {
	wsURL     string
	apiKey    string
	apiSecret string
	ttl       time.Duration
	roomOpts  RoomOptions
	rooms     *lksdk.RoomServiceClient
}

func New(httpURL, wsURL, apiKey, apiSecret string, ttl time.Duration, roomOpts RoomOptions) *Client {
	return &Client{
		wsURL:     wsURL,
		apiKey:    apiKey,
		apiSecret: apiSecret,
		ttl:       ttl,
		roomOpts:  roomOpts,
		rooms:     lksdk.NewRoomServiceClient(httpURL, apiKey, apiSecret),
	}
}

func (c *Client) WSURL() string { return c.wsURL }

// EnsureRoom creates the ride room, or returns the existing one unchanged.
func (c *Client) EnsureRoom(ctx context.Context, rideID uuid.UUID) error {
	_, err := c.rooms.CreateRoom(ctx, &livekit.CreateRoomRequest{
		Name:             RoomName(rideID),
		EmptyTimeout:     toUint32(int64(c.roomOpts.EmptyTimeout / time.Second)),
		DepartureTimeout: toUint32(int64(c.roomOpts.DepartureTimeout / time.Second)),
		MaxParticipants:  toUint32(int64(c.roomOpts.MaxParticipants)),
	})
	if err != nil {
		return fmt.Errorf("create livekit room: %w", err)
	}
	return nil
}

// DeleteRoom disconnects everyone and closes the room. A missing room is not an error.
func (c *Client) DeleteRoom(ctx context.Context, rideID uuid.UUID) error {
	_, err := c.rooms.DeleteRoom(ctx, &livekit.DeleteRoomRequest{
		Room: RoomName(rideID),
	})
	if err != nil && !isNotFound(err) {
		return fmt.Errorf("delete livekit room: %w", err)
	}
	return nil
}

// RemoveParticipant disconnects a rider and revokes their outstanding join
// tokens for this room, so a rider who left cannot reconnect with an old token.
// A rider who is not connected is not an error.
func (c *Client) RemoveParticipant(ctx context.Context, rideID, userID uuid.UUID) error {
	_, err := c.rooms.RemoveParticipant(ctx, &livekit.RoomParticipantIdentity{
		Room:          RoomName(rideID),
		Identity:      userID.String(),
		RevokeTokenTs: time.Now().Unix(),
	})
	if err != nil && !isNotFound(err) {
		return fmt.Errorf("remove livekit participant: %w", err)
	}
	return nil
}

type Token struct {
	JWT       string
	URL       string
	Room      string
	ExpiresAt time.Time
}

// CreateToken mints a short-lived join token. LiveKit refreshes tokens for
// connected participants on its own; clients call the token endpoint again
// only when they reconnect from scratch.
func (c *Client) CreateToken(rideID, userID uuid.UUID, displayName string) (Token, error) {
	room := RoomName(rideID)
	exp := time.Now().Add(c.ttl)
	canPublish := true
	canSubscribe := true

	at := auth.NewAccessToken(c.apiKey, c.apiSecret)
	at.SetIdentity(userID.String()).
		SetName(displayName).
		SetValidFor(c.ttl).
		SetVideoGrant(&auth.VideoGrant{
			RoomJoin:     true,
			Room:         room,
			CanPublish:   &canPublish,
			CanSubscribe: &canSubscribe,
		})

	jwt, err := at.ToJWT()
	if err != nil {
		return Token{}, fmt.Errorf("livekit token: %w", err)
	}

	return Token{
		JWT:       jwt,
		URL:       c.wsURL,
		Room:      room,
		ExpiresAt: exp,
	}, nil
}

// toUint32 clamps v into the uint32 range LiveKit's protobuf fields use.
func toUint32(v int64) uint32 {
	switch {
	case v < 0:
		return 0
	case v > math.MaxUint32:
		return math.MaxUint32
	default:
		return uint32(v)
	}
}

func isNotFound(err error) bool {
	var te twirp.Error
	return errors.As(err, &te) && te.Code() == twirp.NotFound
}
