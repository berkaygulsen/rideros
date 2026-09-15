// Package billing keeps users.plan in step with the store subscription.
//
// RevenueCat fronts both App Store and Play, so neither receipt format nor
// renewal state is parsed here. A webhook wakes us; we then ask RevenueCat
// what the subscriber is actually entitled to rather than interpreting the
// event. One extra call per event, and no event-type mapping to drift.
package billing

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/road-crew/api/internal/db/sqlcdb"
	"github.com/road-crew/api/internal/domain"
)

const defaultAPIBase = "https://api.revenuecat.com/v1"

type Service struct {
	q *sqlcdb.Queries
	// Entitlement identifier configured in RevenueCat, e.g. "pro".
	entitlement   string
	apiBase       string
	apiKey        string
	webhookSecret string
	client        *http.Client
	log           *slog.Logger
}

type Config struct {
	APIBase       string
	APIKey        string
	WebhookSecret string
	Entitlement   string
}

// New returns nil when billing is not configured, which is how the app runs
// before the store products exist: every Pro gate still holds, and plans are
// granted by hand.
func New(pool *pgxpool.Pool, cfg Config, log *slog.Logger) *Service {
	if cfg.APIKey == "" {
		return nil
	}
	if log == nil {
		log = slog.Default()
	}
	if cfg.APIBase == "" {
		cfg.APIBase = defaultAPIBase
	}
	if cfg.Entitlement == "" {
		cfg.Entitlement = domain.PlanPro
	}
	return &Service{
		q:             sqlcdb.New(pool),
		entitlement:   cfg.Entitlement,
		apiBase:       cfg.APIBase,
		apiKey:        cfg.APIKey,
		webhookSecret: cfg.WebhookSecret,
		client:        &http.Client{Timeout: 10 * time.Second},
		log:           log,
	}
}

type Entitlement struct {
	Pro       bool       `json:"pro"`
	ExpiresAt *time.Time `json:"expires_at"`
}

// Sync asks RevenueCat what this rider is entitled to and writes it down.
// The app calls it straight after a purchase so the unlock does not wait on
// the webhook, and the webhook calls it so a purchase made elsewhere lands.
func (s *Service) Sync(ctx context.Context, userID uuid.UUID) (Entitlement, error) {
	state, err := s.fetch(ctx, userID)
	if err != nil {
		return Entitlement{}, err
	}

	plan := domain.PlanFree
	if state.Pro {
		plan = domain.PlanPro
	}
	if _, err := s.q.SetUserPlan(ctx, sqlcdb.SetUserPlanParams{
		ID:            userID,
		Plan:          plan,
		PlanExpiresAt: state.ExpiresAt,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// The update matched nobody. From the app this cannot happen; from
			// a webhook it is routine — a test event, a deleted account, an id
			// that was never ours.
			return Entitlement{}, domain.E(domain.ErrNotFound, domain.ReasonUserNotFound, "user")
		}
		return Entitlement{}, err
	}
	return state, nil
}

type webhookBody struct {
	Event struct {
		Type      string `json:"type"`
		AppUserID string `json:"app_user_id"`
	} `json:"event"`
}

// Webhook verifies the shared secret RevenueCat sends in Authorization, then
// re-reads the subscriber. An unparseable or unknown user is not an error the
// caller should retry, so it reports invalid rather than failing.
func (s *Service) Webhook(ctx context.Context, authorization string, body []byte) error {
	if s.webhookSecret == "" {
		return domain.E(domain.ErrUnauthorized, domain.ReasonInvalidToken, "webhook secret is not configured")
	}
	if subtle.ConstantTimeCompare([]byte(authorization), []byte(s.webhookSecret)) != 1 {
		return domain.E(domain.ErrUnauthorized, domain.ReasonInvalidToken, "bad webhook signature")
	}

	var parsed webhookBody
	if err := json.Unmarshal(body, &parsed); err != nil {
		return domain.E(domain.ErrInvalid, domain.ReasonInvalidJSON, "malformed webhook body")
	}
	userID, err := uuid.Parse(parsed.Event.AppUserID)
	if err != nil {
		// RevenueCat sends anonymous ids for purchases made before sign-in.
		// There is nobody to credit, so acknowledge and move on.
		s.log.InfoContext(ctx, "billing webhook for a non-user", "app_user_id", parsed.Event.AppUserID)
		return nil
	}
	if _, err := s.Sync(ctx, userID); err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			// Nobody here to credit. Answering anything but 200 would have
			// RevenueCat retry an event that can never succeed.
			s.log.InfoContext(ctx, "billing webhook for an unknown user", "user_id", userID)
			return nil
		}
		return err
	}
	s.log.InfoContext(ctx, "billing synced", "user_id", userID, "event", parsed.Event.Type)
	return nil
}

type subscriberResponse struct {
	Subscriber struct {
		Entitlements map[string]struct {
			// Absent or null means a non-expiring entitlement.
			ExpiresDate *time.Time `json:"expires_date"`
		} `json:"entitlements"`
	} `json:"subscriber"`
}

func (s *Service) fetch(ctx context.Context, userID uuid.UUID) (Entitlement, error) {
	endpoint := s.apiBase + "/subscribers/" + url.PathEscape(userID.String())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return Entitlement{}, err
	}
	req.Header.Set("Authorization", "Bearer "+s.apiKey)
	req.Header.Set("Accept", "application/json")

	resp, err := s.client.Do(req)
	if err != nil {
		return Entitlement{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == http.StatusNotFound {
		// Never purchased anything: entitled to nothing, which is not a failure.
		return Entitlement{}, nil
	}
	if resp.StatusCode >= 300 {
		return Entitlement{}, fmt.Errorf("revenuecat: status %d", resp.StatusCode)
	}

	var parsed subscriberResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return Entitlement{}, err
	}
	entitlement, ok := parsed.Subscriber.Entitlements[s.entitlement]
	if !ok {
		return Entitlement{}, nil
	}
	// An expiry in the past is a lapsed subscription, not an active one.
	if entitlement.ExpiresDate != nil && !entitlement.ExpiresDate.After(time.Now()) {
		return Entitlement{ExpiresAt: entitlement.ExpiresDate}, nil
	}
	return Entitlement{Pro: true, ExpiresAt: entitlement.ExpiresDate}, nil
}
