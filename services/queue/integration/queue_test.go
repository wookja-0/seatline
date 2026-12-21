//go:build integration

package integration

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"io"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	tcredis "github.com/testcontainers/testcontainers-go/modules/redis"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/authn"
	"seatline/kit/contract"
	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/logx"
	"seatline/queue/internal/queue"
	"seatline/queue/internal/token"
)

var (
	rdb    *redis.Client
	key    *rsa.PrivateKey
	signer *token.Signer
	t0     = time.Date(2026, 12, 18, 20, 0, 0, 0, time.UTC)
)

type fakeProducer struct {
	mu   sync.Mutex
	recs []*kgo.Record
}

func (f *fakeProducer) ProduceSync(_ context.Context, rs ...*kgo.Record) kgo.ProduceResults {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.recs = append(f.recs, rs...)
	return make(kgo.ProduceResults, len(rs))
}

func TestMain(m *testing.M) {
	ctx := context.Background()
	rc, err := tcredis.Run(ctx, "redis:7.4-alpine")
	if err != nil {
		panic(err)
	}
	u, _ := rc.ConnectionString(ctx)
	opt, _ := redis.ParseURL(u)
	rdb = redis.NewClient(opt)
	key, _ = rsa.GenerateKey(rand.Reader, 2048)
	signer = token.New(key, "q1")
	code := m.Run()
	_ = testcontainers.TerminateContainer(rc)
	os.Exit(code)
}

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

// 새 회차(오픈 시각 open)와 서비스
func newShow(t *testing.T, open time.Time, rate int) (*queue.Service, string, *clock, *fakeProducer) {
	t.Helper()
	show := ids.New()
	rdb.Set(context.Background(), queue.OpenKey(show), open.UnixMilli(), 0)
	c := &clock{t: t0}
	p := &fakeProducer{}
	s := queue.New(rdb, signer, p, queue.Config{AdmitRate: rate, AdmissionTTL: 10 * time.Minute, HeartbeatTTL: 60 * time.Second},
		logx.NewWriter(io.Discard, "queue"), queue.NewMetrics(httpx.Registry()))
	s.Now = c.now
	return s, show, c, p
}

func isCode(err error, code string) bool {
	var e *httpx.Error
	return errors.As(err, &e) && e.Code == code
}

func TestQ1_NotOpenYet(t *testing.T) {
	s, show, _, _ := newShow(t, t0.Add(time.Hour), 50)
	_, err := s.Enter(context.Background(), show, ids.New())
	if !isCode(err, "QUEUE_NOT_OPEN") {
		t.Fatalf("오픈 전 진입: %v", err)
	}
	if _, err := s.Enter(context.Background(), ids.New(), ids.New()); !isCode(err, "NOT_FOUND") {
		t.Fatalf("없는 회차: %v", err)
	}
}

func TestQ2_EnterIdempotent(t *testing.T) {
	s, show, _, _ := newShow(t, t0.Add(-time.Hour), 0) // 입장 0명/초: 순번만 본다
	ctx := context.Background()
	var last queue.EnterResult
	for i := 0; i < 5; i++ {
		last, _ = s.Enter(ctx, show, ids.New())
	}
	again, err := s.Enter(ctx, show, ids.New())
	if err != nil || again.Rank != 6 {
		t.Fatalf("6번째 %d %v", again.Rank, err)
	}
	u := ids.New()
	a, _ := s.Enter(ctx, show, u)
	b, _ := s.Enter(ctx, show, u)
	if a.Rank != b.Rank || a.InitialRank != b.InitialRank || a.Rank != 7 {
		t.Fatalf("두 번 진입 %+v %+v", a, b)
	}
	_ = last
}

func TestQ3_AdmitRate(t *testing.T) {
	s, show, c, p := newShow(t, t0.Add(-time.Hour), 50)
	ctx := context.Background()
	for i := 0; i < 200; i++ {
		if _, err := s.Enter(ctx, show, ids.New()); err != nil {
			t.Fatal(err)
		}
	}
	// 대기열이 비어 있던 첫 1초 동안은 진입 즉시 입장(Q7)이 그 초의 50명을 쓴다
	waiting := func() int64 { n, _ := rdb.ZCard(ctx, "queue:"+show).Result(); return n }
	if w := waiting(); w != 150 {
		t.Fatalf("진입 직후 대기 %d(150)", w)
	}
	c.t = c.t.Add(time.Second)
	for sec := 0; sec < 3; sec++ {
		before := waiting()
		if _, err := s.AdmitOnce(ctx); err != nil {
			t.Fatal(err)
		}
		n := before - waiting()
		if n < 49 || n > 51 {
			t.Fatalf("%d초: 입장 %d명(50±1)", sec, n)
		}
		// 같은 초에 다시 돌려도 이 회차는 더 입장하지 않는다
		b2 := waiting()
		_, _ = s.AdmitOnce(ctx)
		if waiting() != b2 {
			t.Fatal("같은 초에 추가 입장")
		}
		c.t = c.t.Add(time.Second)
	}
	v := contract.New(contract.RepoEventsDir())
	for _, r := range p.recs {
		if err := v.Validate(r.Value); err != nil { // queue.admitted 스키마(K1)
			t.Fatal(err)
		}
	}
}

func TestQ4_Heartbeat(t *testing.T) {
	s, show, c, _ := newShow(t, t0.Add(-time.Hour), 0)
	ctx := context.Background()
	a, b := ids.New(), ids.New()
	_, _ = s.Enter(ctx, show, a)
	_, _ = s.Enter(ctx, show, b)
	c.t = c.t.Add(50 * time.Second)
	if _, err := s.Status(ctx, show, b); err != nil { // b는 하트비트 갱신
		t.Fatal(err)
	}
	c.t = c.t.Add(15 * time.Second) // a는 65초, b는 15초
	if _, err := s.AdmitOnce(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Status(ctx, show, a); !isCode(err, "NOT_IN_QUEUE") {
		t.Fatalf("하트비트 만료자가 남음: %v", err)
	}
	st, _ := s.Status(ctx, show, b)
	if st.Rank != 1 {
		t.Fatalf("b 순번 %d", st.Rank)
	}
	r, _ := s.Enter(ctx, show, a) // 다시 들어오면 맨 뒤
	if r.Rank != 2 {
		t.Fatalf("재진입 순번 %d", r.Rank)
	}
}

type keySource struct{ k *rsa.PublicKey }

func (k keySource) Key(context.Context, string) (*rsa.PublicKey, error) { return k.k, nil }

func TestQ5_AdmissionToken(t *testing.T) {
	s, show, c, _ := newShow(t, t0.Add(-time.Hour), 50)
	ctx := context.Background()
	u := ids.New()
	if _, err := s.Enter(ctx, show, u); err != nil {
		t.Fatal(err)
	}
	st, err := s.Status(ctx, show, u)
	if err != nil || st.State != "ADMITTED" {
		t.Fatalf("%+v %v", st, err)
	}
	// JWKS로 검증: 서명, iss, aud, sub, showId, jti, exp 10분
	jwks := s.Signer.JWKS()["keys"].([]map[string]string)[0]
	if jwks["kid"] != "q1" || jwks["alg"] != "RS256" {
		t.Fatalf("jwks %v", jwks)
	}
	cl, err := authn.Verify(ctx, keySource{&key.PublicKey}, st.AdmissionToken, token.Issuer, token.Audience, c.t)
	if err != nil {
		t.Fatal(err)
	}
	if cl.Sub != u || cl.ShowID != show || cl.Jti == "" || cl.Exp-cl.Iat != 600 {
		t.Fatalf("클레임 %+v", cl)
	}
	adm, _ := s.Admission(ctx, show, u)
	if adm.Jti != cl.Jti {
		t.Fatal("internal admission jti 불일치")
	}
	// 재발급: 다시 대기열을 거쳐 입장하면 이전 jti는 무효
	_ = s.Leave(ctx, show, u)
	c.t = c.t.Add(2 * time.Second)
	_, _ = s.Enter(ctx, show, u)
	st2, _ := s.Status(ctx, show, u)
	adm2, _ := s.Admission(ctx, show, u)
	cl2, _ := authn.Verify(ctx, keySource{&key.PublicKey}, st2.AdmissionToken, token.Issuer, token.Audience, c.t)
	if adm2.Jti == cl.Jti || adm2.Jti != cl2.Jti {
		t.Fatalf("재발급 후 jti: 이전 %s 현재 %s 새 토큰 %s", cl.Jti, adm2.Jti, cl2.Jti)
	}
	if _, err := authn.Verify(ctx, keySource{&key.PublicKey}, st.AdmissionToken, token.Issuer, token.Audience, c.t.Add(11*time.Minute)); err == nil {
		t.Fatal("만료 토큰이 통과")
	}
}

func TestQ6_Leave(t *testing.T) {
	s, show, _, _ := newShow(t, t0.Add(-time.Hour), 0)
	ctx := context.Background()
	u := ids.New()
	_, _ = s.Enter(ctx, show, ids.New())
	_, _ = s.Enter(ctx, show, u)
	if err := s.Leave(ctx, show, u); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Status(ctx, show, u); !isCode(err, "NOT_IN_QUEUE") {
		t.Fatalf("취소 후 순번 남음: %v", err)
	}
}

func TestQ7_ImmediateAdmit(t *testing.T) {
	s, show, _, p := newShow(t, t0.Add(-time.Hour), 50)
	r, err := s.Enter(context.Background(), show, ids.New())
	if err != nil || r.Rank != 0 || len(p.recs) != 1 {
		t.Fatalf("대기 0명 진입: %+v %v 발행 %d", r, err, len(p.recs))
	}
}

func TestQ8_Stats(t *testing.T) {
	s, show, c, _ := newShow(t, t0.Add(-time.Hour), 50)
	ctx := context.Background()
	for i := 0; i < 120; i++ {
		_, _ = s.Enter(ctx, show, ids.New())
	}
	// 비어 있던 첫 1초에 50명은 즉시 입장, 70명 대기
	st, _ := s.Stats(ctx, show)
	if st.Waiting != 70 || st.PeakWaiting != 70 || st.EtaSeconds != float64(70)/50 {
		t.Fatalf("진입 후 %+v", st)
	}
	c.t = c.t.Add(time.Second)
	_, _ = s.AdmitOnce(ctx)
	st, _ = s.Stats(ctx, show)
	if st.Waiting != 20 || st.PeakWaiting != 70 {
		t.Fatalf("입장 후 %+v", st)
	}
}

func TestQ9_SingleAdmitter(t *testing.T) {
	a, _, _, _ := newShow(t, t0.Add(-time.Hour), 50)
	b, _, _, _ := newShow(t, t0.Add(-time.Hour), 50)
	ctx := context.Background()
	rdb.Del(ctx, "queue:lock:admitter")
	la, lb := a.Leader(ctx), b.Leader(ctx)
	if la == lb {
		t.Fatalf("리더가 정확히 하나가 아님: a=%v b=%v", la, lb)
	}
	// 리더는 계속 리더(연장), 다른 쪽은 계속 아님
	for i := 0; i < 3; i++ {
		if a.Leader(ctx) != la || b.Leader(ctx) != lb {
			t.Fatal("리더가 바뀜")
		}
	}
	// 동시에 두 레플리카가 같은 초에 돌아도 입장 수는 ADMIT_RATE 이하
	s, show, c, _ := newShow(t, t0.Add(-time.Hour), 50)
	s2 := *s
	for i := 0; i < 300; i++ {
		_, _ = s.Enter(ctx, show, ids.New())
	}
	c.t = c.t.Add(time.Second)
	before, _ := rdb.ZCard(ctx, "queue:"+show).Result()
	var wg sync.WaitGroup
	for _, x := range []*queue.Service{s, &s2} {
		wg.Add(1)
		go func() { defer wg.Done(); _, _ = x.AdmitOnce(ctx) }()
	}
	wg.Wait()
	after, _ := rdb.ZCard(ctx, "queue:"+show).Result()
	if before-after != 50 {
		t.Fatalf("같은 초 두 레플리카 합계 %d (50이어야 함)", before-after)
	}
}
