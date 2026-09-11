package auth

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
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

type Verifier struct {
	secret  []byte
	aud     string
	jwksURL string
	client  *http.Client
	ttl     time.Duration

	mu        sync.RWMutex
	keys      map[string]any
	fetchedAt time.Time
}

func NewVerifier(secret, audience string) *Verifier {
	return &Verifier{
		secret: []byte(secret),
		aud:    audience,
		client: &http.Client{Timeout: 10 * time.Second},
		ttl:    10 * time.Minute,
	}
}

func (v *Verifier) WithJWKS(url string) *Verifier {
	v.jwksURL = url
	return v
}

func (v *Verifier) Parse(tokenString string) (uuid.UUID, error) {
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{
			jwt.SigningMethodHS256.Alg(),
			jwt.SigningMethodES256.Alg(),
			jwt.SigningMethodRS256.Alg(),
		}),
		jwt.WithAudience(v.aud),
		jwt.WithExpirationRequired(),
	)

	claims := &Claims{}
	token, err := parser.ParseWithClaims(tokenString, claims, v.key)
	if err != nil || !token.Valid {
		return uuid.Nil, fmt.Errorf("%w: invalid token", domain.ErrUnauthorized)
	}

	id, err := uuid.Parse(claims.Subject)
	if err != nil {
		return uuid.Nil, fmt.Errorf("%w: invalid subject", domain.ErrUnauthorized)
	}
	return id, nil
}

func (v *Verifier) key(t *jwt.Token) (any, error) {
	switch t.Method.Alg() {
	case jwt.SigningMethodHS256.Alg():
		if len(v.secret) == 0 {
			return nil, fmt.Errorf("hs256 secret not configured")
		}
		return v.secret, nil
	case jwt.SigningMethodES256.Alg(), jwt.SigningMethodRS256.Alg():
		if v.jwksURL == "" {
			return nil, fmt.Errorf("jwks not configured")
		}
		kid, _ := t.Header["kid"].(string)
		key, err := v.lookup(kid)
		if err != nil {
			return nil, err
		}
		return key, nil
	default:
		return nil, fmt.Errorf("unexpected alg %s", t.Method.Alg())
	}
}

func (v *Verifier) lookup(kid string) (any, error) {
	if key, ok := v.cached(kid); ok {
		return key, nil
	}
	if err := v.refresh(); err != nil {
		return nil, err
	}
	if key, ok := v.cached(kid); ok {
		return key, nil
	}
	if kid == "" {
		v.mu.RLock()
		defer v.mu.RUnlock()
		if len(v.keys) == 1 {
			for _, key := range v.keys {
				return key, nil
			}
		}
	}
	return nil, fmt.Errorf("unknown kid")
}

func (v *Verifier) cached(kid string) (any, bool) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	if time.Since(v.fetchedAt) > v.ttl {
		return nil, false
	}
	if kid == "" {
		return nil, false
	}
	key, ok := v.keys[kid]
	return key, ok
}

func (v *Verifier) refresh() error {
	req, err := http.NewRequest(http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return err
	}
	res, err := v.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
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
		return fmt.Errorf("jwks empty")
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
		xb, err := b64(k.X)
		if err != nil {
			return nil, err
		}
		yb, err := b64(k.Y)
		if err != nil {
			return nil, err
		}
		var curve elliptic.Curve
		switch k.Crv {
		case "P-256":
			curve = elliptic.P256()
		default:
			return nil, fmt.Errorf("unsupported curve %s", k.Crv)
		}
		return &ecdsa.PublicKey{
			Curve: curve,
			X:     new(big.Int).SetBytes(xb),
			Y:     new(big.Int).SetBytes(yb),
		}, nil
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
