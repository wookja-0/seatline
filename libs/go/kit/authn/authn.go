// Package authn: RS256 JWT 검증(JWKS 5분 캐시, 모르는 kid면 즉시 다시 받음). docs/security.md
package authn

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"

	"seatline/kit/httpx"
)

type Claims struct {
	Iss    string `json:"iss"`
	Aud    any    `json:"aud"`
	Sub    string `json:"sub"`
	Email  string `json:"email"`
	Name   string `json:"name"`
	Role   string `json:"role"`
	Iat    int64  `json:"iat"`
	Exp    int64  `json:"exp"`
	Jti    string `json:"jti"`
	ShowID string `json:"showId,omitempty"`
}

func (c Claims) HasAud(a string) bool {
	switch v := c.Aud.(type) {
	case string:
		return v == a
	case []any:
		for _, x := range v {
			if s, _ := x.(string); s == a {
				return true
			}
		}
	}
	return false
}

// KeySource는 kid로 공개키를 찾는다.
type KeySource interface {
	Key(ctx context.Context, kid string) (*rsa.PublicKey, error)
}

type JWKS struct {
	URL    string
	Client *http.Client
	TTL    time.Duration

	mu      sync.Mutex
	keys    map[string]*rsa.PublicKey
	fetched time.Time
}

func NewJWKS(url string) *JWKS {
	return &JWKS{URL: url, Client: httpx.Client(5 * time.Second), TTL: 5 * time.Minute}
}

func (j *JWKS) Key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if k, ok := j.keys[kid]; ok && time.Since(j.fetched) < j.TTL {
		return k, nil
	}
	if err := j.refresh(ctx); err != nil {
		if k, ok := j.keys[kid]; ok { // 받기 실패면 캐시 사용
			return k, nil
		}
		return nil, err
	}
	if k, ok := j.keys[kid]; ok {
		return k, nil
	}
	return nil, fmt.Errorf("unknown kid %q", kid)
}

func (j *JWKS) refresh(ctx context.Context) error {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, j.URL, nil)
	resp, err := j.Client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("jwks status %d", resp.StatusCode)
	}
	var doc struct {
		Keys []struct{ Kty, Kid, N, E string } `json:"keys"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return err
	}
	keys := map[string]*rsa.PublicKey{}
	for _, k := range doc.Keys {
		if k.Kty != "RSA" {
			continue
		}
		n, err1 := base64.RawURLEncoding.DecodeString(k.N)
		e, err2 := base64.RawURLEncoding.DecodeString(k.E)
		if err1 != nil || err2 != nil {
			continue
		}
		keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(new(big.Int).SetBytes(e).Int64())}
	}
	j.keys, j.fetched = keys, time.Now()
	return nil
}

var ErrInvalid = errors.New("invalid token")

// Verify는 서명·iss·aud·exp를 확인한다.
func Verify(ctx context.Context, src KeySource, token, iss, aud string, now time.Time) (Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Claims{}, ErrInvalid
	}
	var hdr struct{ Alg, Kid string }
	hb, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil || json.Unmarshal(hb, &hdr) != nil || hdr.Alg != "RS256" {
		return Claims{}, ErrInvalid
	}
	key, err := src.Key(ctx, hdr.Kid)
	if err != nil {
		return Claims{}, ErrInvalid
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return Claims{}, ErrInvalid
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if rsa.VerifyPKCS1v15(key, crypto.SHA256, sum[:], sig) != nil {
		return Claims{}, ErrInvalid
	}
	var c Claims
	pb, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(pb, &c) != nil {
		return Claims{}, ErrInvalid
	}
	if c.Iss != iss || !c.HasAud(aud) || c.Exp <= now.Unix() || c.Sub == "" {
		return Claims{}, ErrInvalid
	}
	return c, nil
}

type ctxKey struct{}

func FromContext(ctx context.Context) (Claims, bool) {
	c, ok := ctx.Value(ctxKey{}).(Claims)
	return c, ok
}

func WithClaims(ctx context.Context, c Claims) context.Context {
	return context.WithValue(ctx, ctxKey{}, c)
}

// Require는 사용자 JWT(Bearer)가 필요한 라우트 미들웨어. 실패하면 401 UNAUTHENTICATED.
func Require(src KeySource, iss, aud string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := r.Header.Get("Authorization")
			if !strings.HasPrefix(h, "Bearer ") {
				httpx.JSON(w, 401, map[string]any{"error": httpx.ErrUnauthorized})
				return
			}
			c, err := Verify(r.Context(), src, strings.TrimPrefix(h, "Bearer "), iss, aud, time.Now())
			if err != nil {
				httpx.JSON(w, 401, map[string]any{"error": httpx.ErrUnauthorized})
				return
			}
			next.ServeHTTP(w, r.WithContext(WithClaims(r.Context(), c)))
		})
	}
}
