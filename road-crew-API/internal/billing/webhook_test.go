package billing

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/road-crew/api/internal/domain"
)

func testService(secret string) *Service {
	return &Service{webhookSecret: secret, log: slog.Default()}
}

func TestWebhookRefusesWithoutTheSecret(t *testing.T) {
	// Fails closed: an unconfigured secret must not mean "anyone may write plans".
	s := testService("")
	err := s.Webhook(context.Background(), "anything", []byte(`{}`))
	if !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("err = %v, want unauthorized", err)
	}
}

func TestWebhookRefusesAWrongSecret(t *testing.T) {
	s := testService("correct-horse")
	err := s.Webhook(context.Background(), "wrong", []byte(`{}`))
	if !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("err = %v, want unauthorized", err)
	}
}

func TestWebhookAcknowledgesAnAnonymousPurchase(t *testing.T) {
	// RevenueCat sends its own ids for purchases made before sign-in. There is
	// nobody to credit, and retrying will not change that.
	s := testService("correct-horse")
	body := []byte(`{"event":{"type":"INITIAL_PURCHASE","app_user_id":"$RCAnonymousID:abc123"}}`)
	if err := s.Webhook(context.Background(), "correct-horse", body); err != nil {
		t.Fatalf("err = %v, want nil", err)
	}
}

func TestWebhookRejectsAMalformedBody(t *testing.T) {
	s := testService("correct-horse")
	err := s.Webhook(context.Background(), "correct-horse", []byte(`not json`))
	if !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("err = %v, want invalid", err)
	}
}

func TestWebhookSecretComparisonIsLengthSafe(t *testing.T) {
	// A prefix of the real secret must not pass.
	s := testService("correct-horse-battery")
	if err := s.Webhook(context.Background(), "correct", []byte(`{}`)); err == nil ||
		!strings.Contains(err.Error(), "signature") {
		t.Fatalf("err = %v, want a signature refusal", err)
	}
}
