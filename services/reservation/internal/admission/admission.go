// Package admission: 입장 토큰 검증(docs/security.md "입장 토큰").
// queue 내부 JWKS로 서명·iss·aud·exp를 보고, sub=사용자, showId=요청 회차, jti=queue가 가진 현재 jti 인지 확인한다.
package admission

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"seatline/kit/authn"
	"seatline/kit/httpx"
)

var ErrExpired = httpx.E(403, "ADMISSION_EXPIRED", "입장 시간이 지났어요. 대기열에서 다시 입장해 주세요.")

type Verifier struct {
	Base string
	Keys authn.KeySource
	HTTP *http.Client
	Now  func() time.Time
}

func New(queueBase string) *Verifier {
	return &Verifier{Base: queueBase, Keys: authn.NewJWKS(queueBase + "/internal/jwks"), HTTP: httpx.Client(3 * time.Second), Now: time.Now}
}

func (v *Verifier) Check(ctx context.Context, token, userID, showID string) error {
	if token == "" {
		return ErrExpired.With("reason", "MISSING")
	}
	c, err := authn.Verify(ctx, v.Keys, token, "seatline-queue", "seatline-reservation", v.Now())
	if err != nil {
		return ErrExpired.With("reason", "INVALID")
	}
	if c.Sub != userID || c.ShowID != showID {
		return ErrExpired.With("reason", "MISMATCH")
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/internal/admissions/%s/%s", v.Base, showID, userID), nil)
	resp, err := v.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 404 {
		return ErrExpired.With("reason", "REVOKED")
	}
	if resp.StatusCode != 200 {
		return fmt.Errorf("queue admissions status %d", resp.StatusCode)
	}
	var a struct{ Jti string }
	if err := json.NewDecoder(resp.Body).Decode(&a); err != nil {
		return err
	}
	if a.Jti != c.Jti { // 재발급된 토큰만 유효
		return ErrExpired.With("reason", "REISSUED")
	}
	return nil
}
