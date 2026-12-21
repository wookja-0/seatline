//go:build integration

package integration

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"seatline/kit/ids"
	"seatline/reservation/internal/admission"
)

// 가짜 queue: 입장 토큰 서명, /internal/jwks, /internal/admissions/{show}/{user}
type fakeQueue struct {
	key *rsa.PrivateKey
	mu  sync.Mutex
	jti map[string]string // show/user → 현재 jti
	srv *httptest.Server
}

func newFakeQueue() *fakeQueue {
	k, _ := rsa.GenerateKey(rand.Reader, 2048)
	f := &fakeQueue{key: k, jti: map[string]string{}}
	b64 := base64.RawURLEncoding.EncodeToString
	mux := http.NewServeMux()
	mux.HandleFunc("/internal/jwks", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{"kty": "RSA", "kid": "q", "n": b64(k.N.Bytes()), "e": b64(big.NewInt(int64(k.E)).Bytes())}}})
	})
	mux.HandleFunc("/internal/admissions/{show}/{user}", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		j, ok := f.jti[r.PathValue("show")+"/"+r.PathValue("user")]
		f.mu.Unlock()
		if !ok {
			w.WriteHeader(404)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"jti": j})
	})
	f.srv = httptest.NewServer(mux)
	return f
}

// issue: 토큰을 만들고 queue의 현재 jti로 기록(재발급하면 이전 jti는 무효)
func (f *fakeQueue) issue(user, show string) string {
	b64 := base64.RawURLEncoding.EncodeToString
	jti := ids.New()
	h, _ := json.Marshal(map[string]string{"alg": "RS256", "kid": "q"})
	c, _ := json.Marshal(map[string]any{"iss": "seatline-queue", "aud": "seatline-reservation", "sub": user, "showId": show, "jti": jti, "exp": time.Now().Add(10 * time.Minute).Unix()})
	in := b64(h) + "." + b64(c)
	sum := sha256.Sum256([]byte(in))
	sig, _ := rsa.SignPKCS1v15(rand.Reader, f.key, crypto.SHA256, sum[:])
	f.mu.Lock()
	f.jti[show+"/"+user] = jti
	f.mu.Unlock()
	return in + "." + b64(sig)
}

func TestSEC4_AdmissionToken(t *testing.T) {
	q := newFakeQueue()
	defer q.srv.Close()
	s := *svc
	s.Cfg.AdmissionRequired = true
	s.Admission = admission.New(q.srv.URL)
	ctx := context.Background()
	user := ids.New()
	show, other := evs[0].Shows[0].ID, evs[0].Shows[1].ID
	hold := func(token string) error {
		_, err := s.Hold(ctx, user, show, []string{nextSeat(t)}, token)
		return err
	}
	if err := hold(""); !isCode(err, "ADMISSION_EXPIRED") {
		t.Fatalf("토큰 없이: %v", err)
	}
	if err := hold(q.issue(user, other)); !isCode(err, "ADMISSION_EXPIRED") {
		t.Fatalf("다른 회차 토큰: %v", err)
	}
	old := q.issue(user, show)
	_ = q.issue(user, show) // 재발급
	if err := hold(old); !isCode(err, "ADMISSION_EXPIRED") {
		t.Fatalf("재발급 전 토큰: %v", err)
	}
	if err := hold(q.issue(ids.New(), show)); !isCode(err, "ADMISSION_EXPIRED") {
		t.Fatalf("다른 사용자 토큰: %v", err)
	}
	if err := hold(q.issue(user, show)); err != nil {
		t.Fatalf("유효 토큰: %v", err)
	}
}
