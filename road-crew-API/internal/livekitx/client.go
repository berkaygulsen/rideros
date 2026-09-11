package livekitx

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/livekit/protocol/auth"
	"github.com/livekit/protocol/livekit"
	lksdk "github.com/livekit/server-sdk-go/v2"
)

func RoomName(rideID uuid.UUID) string {
	return "ride:" + rideID.String()
}

type Client struct {
	wsURL    string
	apiKey   string
	apiSecret string
	ttl      time.Duration
	rooms    *lksdk.RoomServiceClient
}

func New(httpURL, wsURL, apiKey, apiSecret string, ttl time.Duration) *Client {
	return &Client{
		wsURL:     wsURL,
		apiKey:    apiKey,
		apiSecret: apiSecret,
		ttl:       ttl,
		rooms:     lksdk.NewRoomServiceClient(httpURL, apiKey, apiSecret),
	}
}

func (c *Client) WSURL() string { return c.wsURL }

func (c *Client) EnsureRoom(ctx context.Context, rideID uuid.UUID) error {
	_, err := c.rooms.CreateRoom(ctx, &livekit.CreateRoomRequest{
		Name: RoomName(rideID),
	})
	if err != nil {
		return fmt.Errorf("create livekit room: %w", err)
	}
	return nil
}

func (c *Client) DeleteRoom(ctx context.Context, rideID uuid.UUID) error {
	_, err := c.rooms.DeleteRoom(ctx, &livekit.DeleteRoomRequest{
		Room: RoomName(rideID),
	})
	if err != nil {
		return fmt.Errorf("delete livekit room: %w", err)
	}
	return nil
}

type Token struct {
	JWT       string
	URL       string
	Room      string
	ExpiresAt time.Time
}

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
