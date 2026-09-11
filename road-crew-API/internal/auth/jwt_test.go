package auth

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

var testID = uuid.MustParse("11111111-1111-1111-1111-111111111111")

func hsToken(t *testing.T, secret string) string {
	t.Helper()
	now := time.Now()
	raw := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   testID.String(),
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		IssuedAt:  jwt.NewNumericDate(now),
	})
	signed, err := raw.SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func esToken(t *testing.T, priv *ecdsa.PrivateKey, kid, issuer string) string {
	t.Helper()
	now := time.Now()
	raw := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.RegisteredClaims{
		Subject:   testID.String(),
		Issuer:    issuer,
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		IssuedAt:  jwt.NewNumericDate(now),
	})
	if kid != "" {
		raw.Header["kid"] = kid
	}
	signed, err := raw.SignedString(priv)
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

// jwksServer serves priv's public key under kid and counts requests.
func jwksServer(t *testing.T, priv *ecdsa.PrivateKey, kid string) (*httptest.Server, *atomic.Int32, *atomic.Bool) {
	t.Helper()
	point, err := priv.PublicKey.Bytes()
	if err != nil {
		t.Fatal(err)
	}
	var hits atomic.Int32
	var down atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		if down.Load() {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"keys": []map[string]any{{
				"kty": "EC",
				"alg": "ES256",
				"crv": "P-256",
				"use": "sig",
				"kid": kid,
				"x":   base64.RawURLEncoding.EncodeToString(point[1:33]),
				"y":   base64.RawURLEncoding.EncodeToString(point[33:]),
			}},
		})
	}))
	t.Cleanup(srv.Close)
	return srv, &hits, &down
}

func newKey(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return priv
}

func TestHS256AcceptedWhenEnabled(t *testing.T) {
	got, err := NewVerifier("authenticated").WithHS256("test-secret").Parse(hsToken(t, "test-secret"))
	if err != nil {
		t.Fatal(err)
	}
	if got != testID {
		t.Fatalf("got %s", got)
	}
}

func TestHS256RejectedByDefault(t *testing.T) {
	priv := newKey(t)
	srv, _, _ := jwksServer(t, priv, "k1")
	v := NewVerifier("authenticated").WithJWKS(srv.URL, "")
	if _, err := v.Parse(hsToken(t, "test-secret")); err == nil {
		t.Fatal("HS256 token must be rejected when HS256 is not enabled")
	}
}

func TestHS256RejectsBadSignature(t *testing.T) {
	if _, err := NewVerifier("authenticated").WithHS256("test-secret").Parse(hsToken(t, "other")); err == nil {
		t.Fatal("expected error")
	}
}

func TestES256FromJWKS(t *testing.T) {
	priv := newKey(t)
	srv, _, _ := jwksServer(t, priv, "k1")
	got, err := NewVerifier("authenticated").WithJWKS(srv.URL, "").Parse(esToken(t, priv, "k1", ""))
	if err != nil {
		t.Fatal(err)
	}
	if got != testID {
		t.Fatalf("got %s", got)
	}
}

func TestES256RejectedWithoutJWKS(t *testing.T) {
	priv := newKey(t)
	if _, err := NewVerifier("authenticated").WithHS256("secret").Parse(esToken(t, priv, "k1", "")); err == nil {
		t.Fatal("expected error")
	}
}

func TestES256IssuerMustMatch(t *testing.T) {
	priv := newKey(t)
	srv, _, _ := jwksServer(t, priv, "k1")
	v := NewVerifier("authenticated").WithJWKS(srv.URL, "https://proj.supabase.co/auth/v1")
	if _, err := v.Parse(esToken(t, priv, "k1", "https://evil.example/auth/v1")); err == nil {
		t.Fatal("expected issuer mismatch error")
	}
	if _, err := v.Parse(esToken(t, priv, "k1", "https://proj.supabase.co/auth/v1")); err != nil {
		t.Fatalf("matching issuer: %v", err)
	}
}

func TestUnknownKidDoesNotHammerJWKS(t *testing.T) {
	priv := newKey(t)
	srv, hits, _ := jwksServer(t, priv, "k1")
	v := NewVerifier("authenticated").WithJWKS(srv.URL, "")

	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, _ = v.Parse(esToken(t, priv, uuid.NewString(), ""))
		}(i)
	}
	wg.Wait()
	if n := hits.Load(); n != 1 {
		t.Fatalf("jwks fetched %d times, want 1", n)
	}
}

func TestStaleKeysUsedWhenJWKSDown(t *testing.T) {
	priv := newKey(t)
	srv, _, down := jwksServer(t, priv, "k1")
	v := NewVerifier("authenticated").WithJWKS(srv.URL, "")
	v.ttl = time.Millisecond
	v.minWait = 0

	if _, err := v.Parse(esToken(t, priv, "k1", "")); err != nil {
		t.Fatal(err)
	}
	down.Store(true)
	time.Sleep(5 * time.Millisecond)
	if _, err := v.Parse(esToken(t, priv, "k1", "")); err != nil {
		t.Fatalf("stale key should still verify: %v", err)
	}
}
