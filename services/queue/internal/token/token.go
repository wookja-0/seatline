// Package token: 입장 토큰(RS256, queue-admission-keys). docs/security.md "입장 토큰"
package token

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"time"

	"seatline/kit/ids"
)

const (
	Issuer   = "seatline-queue"
	Audience = "seatline-reservation"
)

type Signer struct {
	key *rsa.PrivateKey
	Kid string
}

func Load(privatePath string) (*Signer, error) {
	b, err := os.ReadFile(privatePath)
	if err != nil {
		return nil, err
	}
	blk, _ := pem.Decode(b)
	if blk == nil {
		return nil, errors.New("PEM 아님")
	}
	k, err := x509.ParsePKCS8PrivateKey(blk.Bytes)
	if err != nil {
		if k2, err2 := x509.ParsePKCS1PrivateKey(blk.Bytes); err2 == nil {
			k = k2
		} else {
			return nil, err
		}
	}
	rk, ok := k.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("RSA 키 아님")
	}
	kid := "default"
	if v, err := os.ReadFile(filepath.Join(filepath.Dir(privatePath), "kid")); err == nil && strings.TrimSpace(string(v)) != "" {
		kid = strings.TrimSpace(string(v))
	}
	return &Signer{key: rk, Kid: kid}, nil
}

func New(key *rsa.PrivateKey, kid string) *Signer { return &Signer{key: key, Kid: kid} }

type Issued struct {
	Token     string
	Jti       string
	ExpiresAt time.Time
}

func b64(v []byte) string { return base64.RawURLEncoding.EncodeToString(v) }

// Issue: sub=userId, showId, jti, exp=now+ttl
func (s *Signer) Issue(userID, showID string, now time.Time, ttl time.Duration) (Issued, error) {
	jti := ids.New()
	exp := now.Add(ttl)
	h, _ := json.Marshal(map[string]string{"alg": "RS256", "typ": "JWT", "kid": s.Kid})
	c, _ := json.Marshal(map[string]any{"iss": Issuer, "aud": Audience, "sub": userID, "showId": showID, "jti": jti,
		"iat": now.Unix(), "exp": exp.Unix()})
	input := b64(h) + "." + b64(c)
	sum := sha256.Sum256([]byte(input))
	sig, err := rsa.SignPKCS1v15(rand.Reader, s.key, crypto.SHA256, sum[:])
	if err != nil {
		return Issued{}, err
	}
	return Issued{Token: input + "." + b64(sig), Jti: jti, ExpiresAt: exp}, nil
}

// JWKS: 공개키(reservation이 /internal/jwks 로 받아 검증)
func (s *Signer) JWKS() map[string]any {
	pub := s.key.PublicKey
	return map[string]any{"keys": []map[string]string{{
		"kty": "RSA", "kid": s.Kid, "alg": "RS256", "use": "sig",
		"n": b64(pub.N.Bytes()), "e": b64(big.NewInt(int64(pub.E)).Bytes()),
	}}}
}
