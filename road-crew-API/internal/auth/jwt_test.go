package auth

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

func TestParseValidToken(t *testing.T) {
	secret := "test-secret"
	id := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	now := time.Now()
	raw := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   id.String(),
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		IssuedAt:  jwt.NewNumericDate(now),
	})
	signed, err := raw.SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}

	got, err := NewVerifier(secret, "authenticated").Parse(signed)
	if err != nil {
		t.Fatal(err)
	}
	if got != id {
		t.Fatalf("got %s", got)
	}
}

func TestParseRejectsBadSignature(t *testing.T) {
	id := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	raw := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		Subject:   id.String(),
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	signed, err := raw.SignedString([]byte("other"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewVerifier("test-secret", "authenticated").Parse(signed); err == nil {
		t.Fatal("expected error")
	}
}

func TestParseES256FromJWKS(t *testing.T) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	kid := "test-kid"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"keys": []map[string]any{{
				"kty": "EC",
				"alg": "ES256",
				"crv": "P-256",
				"use": "sig",
				"kid": kid,
				"x":   base64.RawURLEncoding.EncodeToString(pad(priv.X, 32)),
				"y":   base64.RawURLEncoding.EncodeToString(pad(priv.Y, 32)),
			}},
		})
	}))
	t.Cleanup(srv.Close)

	id := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	now := time.Now()
	raw := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.RegisteredClaims{
		Subject:   id.String(),
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		IssuedAt:  jwt.NewNumericDate(now),
	})
	raw.Header["kid"] = kid
	signed, err := raw.SignedString(priv)
	if err != nil {
		t.Fatal(err)
	}

	got, err := NewVerifier("unused", "authenticated").WithJWKS(srv.URL).Parse(signed)
	if err != nil {
		t.Fatal(err)
	}
	if got != id {
		t.Fatalf("got %s", got)
	}
}

func TestParseES256RejectedWithoutJWKS(t *testing.T) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	raw := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.RegisteredClaims{
		Subject:   id.String(),
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	signed, err := raw.SignedString(priv)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewVerifier("secret", "authenticated").Parse(signed); err == nil {
		t.Fatal("expected error")
	}
}

func pad(n *big.Int, size int) []byte {
	return n.FillBytes(make([]byte, size))
}
