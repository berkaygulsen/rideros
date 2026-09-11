package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/road-crew/api/internal/domain"
)

type Claims struct {
	Role string `json:"role"`
	jwt.RegisteredClaims
}

// Verifier validates Supabase access tokens.
//
// Production tokens are ES256/RS256 and verified against the project JWKS.
// HS256 (shared secret) is accepted only when explicitly enabled with
// WithHS256 — anyone holding that secret can mint a token for any user,
// so it is meant for local development and cmd/devtoken.
type Verifier struct {
	aud    string
	secret []byte // non-empty only when HS256 is enabled

	jwksURL string
	issuer  string
	client  *http.Client
	ttl     time.Duration // keys older than this are refreshed
	minWait time.Duration // min gap between JWKS fetches (throttles unknown kids)

	mu        sync.RWMutex
	keys      map[string]any
	fetchedAt time.Time

	refreshMu   sync.Mutex // one JWKS fetch at a time
	lastAttempt time.Time
	lastErr     error
}

func NewVerifier(audience string) *Verifier {
	return &Verifier{
		aud:     audience,
		client:  &http.Client{Timeout: 5 * time.Second},
		ttl:     10 * time.Minute,
		minWait: 30 * time.Second,
	}
}

// WithHS256 enables shared-secret tokens. Development only.
func (v *Verifier) WithHS256(secret string) *Verifier {
	v.secret = []byte(secret)
	return v
}

// WithJWKS enables ES256/RS256 verification. When issuer is non-empty,
// asymmetric tokens must carry a matching iss claim.
func (v *Verifier) WithJWKS(url, issuer string) *Verifier {
	v.jwksURL = url
	v.issuer = issuer
	return v
}

func (v *Verifier) HS256Enabled() bool { return len(v.secret) > 0 }

func (v *Verifier) Parse(tokenString string) (uuid.UUID, error) {
	methods := []string{}
	if v.HS256Enabled() {
		methods = append(methods, jwt.SigningMethodHS256.Alg())
	}
	if v.jwksURL != "" {
		methods = append(methods, jwt.SigningMethodES256.Alg(), jwt.SigningMethodRS256.Alg())
	}

	parser := jwt.NewParser(
		jwt.WithValidMethods(methods),
		jwt.WithAudience(v.aud),
		jwt.WithExpirationRequired(),
	)

	claims := &Claims{}
	token, err := parser.ParseWithClaims(tokenString, claims, v.key)
	if err != nil || !token.Valid {
		return uuid.Nil, domain.E(domain.ErrUnauthorized, "invalid_token", "invalid token")
	}

	if v.issuer != "" && token.Method.Alg() != jwt.SigningMethodHS256.Alg() && claims.Issuer != v.issuer {
		return uuid.Nil, domain.E(domain.ErrUnauthorized, "invalid_token", "invalid issuer")
	}

	id, err := uuid.Parse(claims.Subject)
	if err != nil {
		return uuid.Nil, domain.E(domain.ErrUnauthorized, "invalid_token", "invalid subject")
	}
	return id, nil
}

func (v *Verifier) key(t *jwt.Token) (any, error) {
	switch t.Method.Alg() {
	case jwt.SigningMethodHS256.Alg():
		if !v.HS256Enabled() {
			return nil, errors.New("hs256 disabled")
		}
		return v.secret, nil
	case jwt.SigningMethodES256.Alg(), jwt.SigningMethodRS256.Alg():
		if v.jwksURL == "" {
			return nil, errors.New("jwks not configured")
		}
		kid, _ := t.Header["kid"].(string)
		return v.lookup(kid)
	default:
		return nil, fmt.Errorf("unexpected alg %s", t.Method.Alg())
	}
}

var errUnknownKid = errors.New("unknown kid")

func (v *Verifier) lookup(kid string) (any, error) {
	if key, fresh, ok := v.cached(kid); ok && fresh {
		return key, nil
	}
	refreshErr := v.maybeRefresh()
	// A stale key is still better than failing every request while Supabase
	// is unreachable; key rotation keeps old kids valid for a while anyway.
	if key, _, ok := v.cached(kid); ok {
		return key, nil
	}
	if refreshErr != nil {
		return nil, refreshErr
	}
	return nil, errUnknownKid
}

// cached returns the key for kid (or the only key when kid is empty) and
// whether the key set is still within its TTL.
func (v *Verifier) cached(kid string) (key any, fresh bool, ok bool) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	fresh = time.Since(v.fetchedAt) <= v.ttl
	if kid == "" {
		if len(v.keys) == 1 {
			for _, k := range v.keys {
				return k, fresh, true
			}
		}
		return nil, fresh, false
	}
	key, ok = v.keys[kid]
	return key, fresh, ok
}

// maybeRefresh fetches the JWKS unless a fetch was attempted within minWait.
// Concurrent callers wait for the in-flight fetch instead of starting their own,
// so a burst of tokens with random kids costs at most one request per minWait.
func (v *Verifier) maybeRefresh() error {
	v.refreshMu.Lock()
	defer v.refreshMu.Unlock()
	if !v.lastAttempt.IsZero() && time.Since(v.lastAttempt) < v.minWait {
		return v.lastErr
	}
	v.lastAttempt = time.Now()
	v.lastErr = v.refresh()
	return v.lastErr
}

func (v *Verifier) refresh() error {
	ctx, cancel := context.WithTimeout(context.Background(), v.client.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return err
	}
	res, err := v.client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("jwks status %d", res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}

	var doc struct {
		Keys []jwk `json:"keys"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return err
	}

	keys := make(map[string]any, len(doc.Keys))
	for i, k := range doc.Keys {
		pub, err := k.public()
		if err != nil {
			continue
		}
		id := k.Kid
		if id == "" {
			id = fmt.Sprintf("%d", i)
		}
		keys[id] = pub
	}
	if len(keys) == 0 {
		return errors.New("jwks empty")
	}

	v.mu.Lock()
	v.keys = keys
	v.fetchedAt = time.Now()
	v.mu.Unlock()
	return nil
}

type jwk struct {
	Kid string `json:"kid"`
	Kty string `json:"kty"`
	Alg string `json:"alg"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
	N   string `json:"n"`
	E   string `json:"e"`
}

func (k jwk) public() (any, error) {
	switch k.Kty {
	case "EC":
		if k.Crv != "P-256" {
			return nil, fmt.Errorf("unsupported curve %s", k.Crv)
		}
		xb, err := b64(k.X)
		if err != nil {
			return nil, err
		}
		yb, err := b64(k.Y)
		if err != nil {
			return nil, err
		}
		if len(xb) != 32 || len(yb) != 32 {
			return nil, errors.New("invalid P-256 coordinates")
		}
		// Uncompressed SEC 1 point: 0x04 || X || Y. Parsing also rejects
		// points that are not on the curve.
		point := append(append([]byte{4}, xb...), yb...)
		return ecdsa.ParseUncompressedPublicKey(elliptic.P256(), point)
	case "RSA":
		nb, err := b64(k.N)
		if err != nil {
			return nil, err
		}
		eb, err := b64(k.E)
		if err != nil {
			return nil, err
		}
		return &rsa.PublicKey{
			N: new(big.Int).SetBytes(nb),
			E: int(new(big.Int).SetBytes(eb).Int64()),
		}, nil
	default:
		return nil, fmt.Errorf("unsupported kty %s", k.Kty)
	}
}

func b64(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(s)
}
