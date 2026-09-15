// Package push delivers notifications through Expo's push service, which
// fronts APNs and FCM so the server never handles either credential.
package push

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

// Expo accepts at most 100 messages per request.
const chunkSize = 100

const defaultEndpoint = "https://exp.host/--/api/v2/push/send"

type Service struct {
	q        *sqlcdb.Queries
	client   *http.Client
	endpoint string
	log      *slog.Logger
}

func New(pool *pgxpool.Pool, endpoint string, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	if endpoint == "" {
		endpoint = defaultEndpoint
	}
	return &Service{
		q:        sqlcdb.New(pool),
		client:   &http.Client{Timeout: 10 * time.Second},
		endpoint: endpoint,
		log:      log,
	}
}

// Kind names a notification the product sends. Text lives here rather than
// in the caller so every language stays in one place.
type Kind string

const (
	KindSOS         Kind = "sos"
	KindRideStarted Kind = "ride_started"
	KindRideEnded   Kind = "ride_ended"
	KindClubPost    Kind = "club_post"
	KindClubRide    Kind = "club_ride"
	KindRideSoon    Kind = "ride_soon"
)

type text struct{ Title, Body string }

// Body takes one %s: the rider or ride the notification is about.
var texts = map[Kind]map[string]text{
	KindSOS: {
		"en": {"SOS", "%s needs help"},
		"tr": {"SOS", "%s yardım istiyor"},
	},
	KindRideStarted: {
		"en": {"Ride started", "%s is live — join the voice channel"},
		"tr": {"Sürüş başladı", "%s başladı — ses kanalına katıl"},
	},
	KindRideEnded: {
		"en": {"Ride ended", "%s is over"},
		"tr": {"Sürüş bitti", "%s sona erdi"},
	},
	KindClubPost: {
		"en": {"Club announcement", "%s"},
		"tr": {"Kulüp duyurusu", "%s"},
	},
	KindClubRide: {
		"en": {"New ride", "%s — tap to join"},
		"tr": {"Yeni sürüş", "%s — katılmak için dokun"},
	},
	KindRideSoon: {
		"en": {"Ride starts soon", "%s starts in half an hour"},
		"tr": {"Sürüş yaklaşıyor", "%s yarım saat sonra başlıyor"},
	},
}

// Notification is one push, rendered per recipient locale.
type Notification struct {
	Kind Kind
	// Subject fills the %s in the body: a rider's name or a ride title.
	Subject  string
	Data     map[string]any
	Priority string // "high" for SOS, empty for the default
	// Where tapping it should land. Stored with the row so the in-app list
	// can open the same screen the push would have.
	RideID *uuid.UUID
	ClubID *uuid.UUID
}

func (n Notification) render(locale string) (string, string) {
	byLocale, ok := texts[n.Kind]
	if !ok {
		return string(n.Kind), n.Subject
	}
	t, ok := byLocale[locale]
	if !ok {
		t = byLocale["en"]
	}
	return t.Title, fmt.Sprintf(t.Body, n.Subject)
}

func (s *Service) Register(ctx context.Context, userID uuid.UUID, token, platform string) error {
	token = strings.TrimSpace(token)
	// Expo tokens look like ExponentPushToken[xxx]; reject anything else early
	// so a bad client cannot fill the table with junk we will never deliver to.
	if !strings.HasPrefix(token, "ExponentPushToken[") && !strings.HasPrefix(token, "ExpoPushToken[") {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "token")
	}
	if platform != "ios" && platform != "android" {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidField, "platform")
	}
	return s.q.UpsertPushToken(ctx, sqlcdb.UpsertPushTokenParams{
		Token:    token,
		UserID:   userID,
		Platform: platform,
	})
}

func (s *Service) Unregister(ctx context.Context, userID uuid.UUID, token string) error {
	return s.q.DeletePushToken(ctx, sqlcdb.DeletePushTokenParams{
		Token:  strings.TrimSpace(token),
		UserID: userID,
	})
}

// rideFromData pulls the ride out of the push payload, so a caller that
// already put it there does not have to repeat itself on the struct.
func rideFromData(data map[string]any) *uuid.UUID {
	raw, ok := data["ride_id"].(string)
	if !ok {
		return nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil
	}
	return &id
}

// record writes the notification into the rider's list.
//
// This is deliberately separate from delivery: push reaches whoever had a
// token and the permission at that moment, and a rider who was out of signal
// or had notifications off would otherwise never learn a ride had started.
// Like delivery it is best effort — a failure here must not fail the action.
func (s *Service) record(ctx context.Context, userIDs []uuid.UUID, n Notification) {
	if len(userIDs) == 0 {
		return
	}
	err := s.q.InsertNotifications(ctx, sqlcdb.InsertNotificationsParams{
		UserIds: userIDs,
		Kind:    string(n.Kind),
		Subject: n.Subject,
		RideID:  n.RideID,
		ClubID:  n.ClubID,
	})
	if err != nil {
		s.log.WarnContext(ctx, "record notifications", "kind", n.Kind, "err", err)
	}
}

// List returns one rider's notifications, newest first.
func (s *Service) List(ctx context.Context, userID uuid.UUID, before *time.Time, limit int) ([]sqlcdb.Notification, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	items, err := s.q.ListNotifications(ctx, sqlcdb.ListNotificationsParams{
		UserID:    userID,
		Before:    before,
		PageLimit: int32(limit),
	})
	if err != nil {
		return nil, 0, err
	}
	unread, err := s.q.CountUnreadNotifications(ctx, userID)
	if err != nil {
		return nil, 0, err
	}
	return items, unread, nil
}

// MarkRead clears the badge. Everything at once: a list a rider has scrolled
// is a list they have seen, and per-row read state buys nothing here.
func (s *Service) MarkRead(ctx context.Context, userID uuid.UUID) error {
	return s.q.MarkNotificationsRead(ctx, userID)
}

// NotifyClub sends to every joined club member except the one who triggered it.
func (s *Service) NotifyClub(ctx context.Context, clubID, exceptUserID uuid.UUID, n Notification) {
	// The club is where this happened; a club ride announcement also carries
	// the ride, and tapping it should open the ride rather than the feed.
	if n.ClubID == nil {
		n.ClubID = &clubID
	}
	if n.RideID == nil {
		n.RideID = rideFromData(n.Data)
	}
	if members, err := s.q.ListClubMemberIDs(ctx, sqlcdb.ListClubMemberIDsParams{
		ClubID: clubID,
		UserID: exceptUserID,
	}); err == nil {
		s.record(ctx, members, n)
	} else {
		s.log.WarnContext(ctx, "club members", "club_id", clubID, "err", err)
	}

	rows, err := s.q.ListClubPushTokens(ctx, sqlcdb.ListClubPushTokensParams{
		ClubID: clubID,
		UserID: exceptUserID,
	})
	if err != nil {
		s.log.WarnContext(ctx, "club push tokens", "club_id", clubID, "err", err)
		return
	}
	byLocale := map[string][]string{}
	for _, row := range rows {
		byLocale[row.Locale] = append(byLocale[row.Locale], row.Token)
	}
	for locale, tokens := range byLocale {
		title, body := n.render(locale)
		s.send(ctx, tokens, title, body, n)
	}
}

// NotifyRide sends to every joined member except the rider who triggered it.
// Delivery is best effort: a push that fails must never fail the ride action
// that caused it, so callers ignore the error and this logs instead.
func (s *Service) NotifyRide(ctx context.Context, rideID, exceptUserID uuid.UUID, n Notification) {
	if n.RideID == nil {
		n.RideID = &rideID
	}
	if members, err := s.q.ListRideMemberIDs(ctx, sqlcdb.ListRideMemberIDsParams{
		RideID: rideID,
		UserID: exceptUserID,
	}); err == nil {
		s.record(ctx, members, n)
	} else {
		s.log.WarnContext(ctx, "ride members", "ride_id", rideID, "err", err)
	}

	rows, err := s.q.ListRidePushTokens(ctx, sqlcdb.ListRidePushTokensParams{
		RideID: rideID,
		UserID: exceptUserID,
	})
	if err != nil {
		s.log.WarnContext(ctx, "push tokens", "ride_id", rideID, "err", err)
		return
	}
	byLocale := map[string][]string{}
	for _, row := range rows {
		byLocale[row.Locale] = append(byLocale[row.Locale], row.Token)
	}
	for locale, tokens := range byLocale {
		title, body := n.render(locale)
		s.send(ctx, tokens, title, body, n)
	}
}

type expoMessage struct {
	To       string         `json:"to"`
	Title    string         `json:"title"`
	Body     string         `json:"body"`
	Data     map[string]any `json:"data,omitempty"`
	Sound    string         `json:"sound"`
	Priority string         `json:"priority,omitempty"`
}

type expoResponse struct {
	Data []struct {
		Status  string `json:"status"`
		Message string `json:"message"`
		Details struct {
			Error string `json:"error"`
		} `json:"details"`
	} `json:"data"`
}

func (s *Service) send(ctx context.Context, tokens []string, title, body string, n Notification) {
	for start := 0; start < len(tokens); start += chunkSize {
		end := min(start+chunkSize, len(tokens))
		chunk := tokens[start:end]

		payload := make([]expoMessage, 0, len(chunk))
		for _, token := range chunk {
			payload = append(payload, expoMessage{
				To:       token,
				Title:    title,
				Body:     body,
				Data:     n.Data,
				Sound:    "default",
				Priority: n.Priority,
			})
		}
		dead, err := s.post(ctx, payload)
		if err != nil {
			s.log.WarnContext(ctx, "expo push", "count", len(chunk), "err", err)
			continue
		}
		// Expo reports uninstalled devices; drop them so the table stays small
		// and later sends are not padded with tokens that can never deliver.
		if len(dead) > 0 {
			gone := make([]string, 0, len(dead))
			for _, i := range dead {
				if i < len(chunk) {
					gone = append(gone, chunk[i])
				}
			}
			if err := s.q.DeletePushTokens(ctx, gone); err != nil {
				s.log.WarnContext(ctx, "prune push tokens", "err", err)
			}
		}
	}
}

// post returns the indexes of messages Expo rejected as undeliverable.
func (s *Service) post(ctx context.Context, payload []expoMessage) ([]int, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("expo push: status %d", resp.StatusCode)
	}

	var parsed expoResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	var dead []int
	for i, ticket := range parsed.Data {
		if ticket.Status == "ok" {
			continue
		}
		if ticket.Details.Error == "DeviceNotRegistered" {
			dead = append(dead, i)
			continue
		}
		s.log.Warn("expo push ticket", "error", ticket.Details.Error, "message", ticket.Message)
	}
	return dead, nil
}
