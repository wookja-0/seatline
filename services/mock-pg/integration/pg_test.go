//go:build integration

package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	tcredis "github.com/testcontainers/testcontainers-go/modules/redis"

	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/mock-pg/internal/pg"
)

var (
	srv *httptest.Server
	s   *pg.Server
	cl  = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
)

func TestMain(m *testing.M) {
	ctx := context.Background()
	rc, err := tcredis.Run(ctx, "redis:7.4-alpine")
	if err != nil {
		panic(err)
	}
	u, _ := rc.ConnectionString(ctx)
	opt, _ := redis.ParseURL(u)
	reg := httpx.Registry()
	log := logx.NewWriter(io.Discard, "mock-pg")
	s = &pg.Server{Store: &pg.Store{R: redis.NewClient(opt)}, Log: log, AllowedOrigins: []string{"http://localhost"},
		SessionTTL: 5 * time.Minute, TokenTTL: 10 * time.Minute, Now: kst.Now, Confirms: pg.NewCounter(reg)}
	r := chi.NewRouter()
	r.Use(httpx.Middleware("mock-pg", log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, nil)
	s.Routes(r)
	srv = httptest.NewServer(r)
	code := m.Run()
	srv.Close()
	_ = testcontainers.TerminateContainer(rc)
	os.Exit(code)
}

func post(t *testing.T, path string, body any, headers map[string]string) (*http.Response, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", srv.URL+path, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := cl.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp, out
}

func session(t *testing.T, amount int) (pid, sid string) {
	t.Helper()
	pid = ids.New()
	resp, out := post(t, "/v1/sessions", map[string]any{"paymentId": pid, "orderId": "R-0193B6C4", "orderName": "겨울 재즈 나이트 · R석 2매",
		"amount": amount, "method": "card", "successUrl": "http://localhost/payments/success", "failUrl": "http://localhost/payments/fail",
		"expiresAt": kst.Format(time.Now().Add(4 * time.Minute))}, nil)
	if resp.StatusCode != 201 {
		t.Fatalf("세션 생성 %d %v", resp.StatusCode, out)
	}
	if out["checkoutUrl"] != "/pg/checkout/"+out["sessionId"].(string) {
		t.Fatalf("checkoutUrl %v", out)
	}
	return pid, out["sessionId"].(string)
}

func authorize(t *testing.T, sid, outcome string) *url.URL {
	t.Helper()
	resp, err := cl.PostForm(srv.URL+"/pg/checkout/"+sid+"/authorize", url.Values{"outcome": {outcome}})
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 303 {
		t.Fatalf("authorize %d", resp.StatusCode)
	}
	u, _ := url.Parse(resp.Header.Get("Location"))
	return u
}

func TestPG1_SessionAndCheckoutPage(t *testing.T) {
	_, sid := session(t, 198000)
	resp, err := http.Get(srv.URL + "/pg/checkout/" + sid)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	html := string(b)
	for _, want := range []string{"198,000원", "seatline", "겨울 재즈 나이트 · R석 2매", "R-0193B6C4", "pg-test-outcome-approve", "pg-test-outcome-declined", "pg-test-outcome-limit", "pg-approve", "pg-cancel", "테스트 환경"} {
		if !strings.Contains(html, want) {
			t.Fatalf("결제창에 %q 없음", want)
		}
	}
	if r, _ := http.Get(srv.URL + "/pg/checkout/" + ids.New()); r.StatusCode != 404 {
		t.Fatal("없는 세션은 만료 안내 404")
	}
}

func TestPG2_AuthorizeRedirects(t *testing.T) {
	pid, sid := session(t, 1000)
	u := authorize(t, sid, "approve")
	if u.Path != "/payments/success" || u.Query().Get("paymentId") != pid || u.Query().Get("pgToken") == "" || u.Query().Get("amount") != "1000" {
		t.Fatalf("승인 → %s", u)
	}
	// 브라우저 [취소]: 선택된 라디오 값(approve)과 버튼 값(cancel)이 함께 온다 → 취소
	pc, sc := session(t, 1000)
	resp, err := cl.PostForm(srv.URL+"/pg/checkout/"+sc+"/authorize", url.Values{"outcome": {"approve", "cancel"}})
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if loc, _ := url.Parse(resp.Header.Get("Location")); loc.Path != "/payments/fail" || loc.Query().Get("code") != "USER_CANCELED" || loc.Query().Get("paymentId") != pc {
		t.Fatalf("취소 버튼 → %s", resp.Header.Get("Location"))
	}
	for outcome, code := range map[string]string{"declined": "CARD_DECLINED", "limit": "LIMIT_EXCEEDED", "cancel": "USER_CANCELED"} {
		p, sid := session(t, 1000)
		u := authorize(t, sid, outcome)
		if u.Path != "/payments/fail" || u.Query().Get("code") != code || u.Query().Get("paymentId") != p || u.Query().Get("message") == "" {
			t.Fatalf("%s → %s", outcome, u)
		}
	}
}

func TestPG3_RedirectAllowList(t *testing.T) {
	for _, bad := range []string{"https://evil.example/success", "http://localhost.evil.example/x", "//evil.example", "javascript:alert(1)"} {
		resp, out := post(t, "/v1/sessions", map[string]any{"paymentId": ids.New(), "amount": 1000, "method": "card",
			"successUrl": bad, "failUrl": "http://localhost/payments/fail"}, nil)
		if resp.StatusCode != 400 || out["error"].(map[string]any)["code"] != "INVALID_REDIRECT" {
			t.Fatalf("%s 허용됨 %d", bad, resp.StatusCode)
		}
	}
}

func confirm(t *testing.T, pid, tok string, amount int, key string) (*http.Response, map[string]any) {
	return post(t, "/v1/payments/confirm", map[string]any{"paymentId": pid, "pgToken": tok, "amount": amount}, map[string]string{"Idempotency-Key": key})
}

func TestPG4_TokenSingleUseAndAmount(t *testing.T) {
	pid, sid := session(t, 5000)
	tok := authorize(t, sid, "approve").Query().Get("pgToken")
	if resp, out := confirm(t, pid, tok, 4000, ids.New()); resp.StatusCode != 400 || out["error"].(map[string]any)["code"] != "AMOUNT_MISMATCH" {
		t.Fatalf("금액 불일치 %d %v", resp.StatusCode, out)
	}
	// 금액 불일치로 토큰을 이미 썼으므로 같은 토큰은 다시 못 쓴다
	if resp, out := confirm(t, pid, tok, 5000, ids.New()); resp.StatusCode != 400 || out["error"].(map[string]any)["code"] != "INVALID_TOKEN" {
		t.Fatalf("토큰 재사용 %d %v", resp.StatusCode, out)
	}
	pid2, sid2 := session(t, 5000)
	tok2 := authorize(t, sid2, "approve").Query().Get("pgToken")
	if resp, _ := confirm(t, pid2, tok2, 5000, pid2); resp.StatusCode != 200 {
		t.Fatal("정상 승인 실패")
	}
	if resp, out := confirm(t, pid2, tok2, 5000, ids.New()); resp.StatusCode != 400 || out["error"].(map[string]any)["code"] != "INVALID_TOKEN" {
		t.Fatalf("다른 키로 토큰 재사용 %d", resp.StatusCode)
	}
	// 만료: TTL이 지난 토큰
	pid3, sid3 := session(t, 5000)
	tok3 := authorize(t, sid3, "approve").Query().Get("pgToken")
	s.Store.R.Del(context.Background(), "pg:token:"+tok3)
	if resp, _ := confirm(t, pid3, tok3, 5000, pid3); resp.StatusCode != 400 {
		t.Fatal("만료 토큰이 승인됨")
	}
}

func TestPG5_ConfirmIdempotent(t *testing.T) {
	pid, sid := session(t, 7000)
	tok := authorize(t, sid, "approve").Query().Get("pgToken")
	var wg sync.WaitGroup
	results := make([]map[string]any, 5)
	codes := make([]int, 5)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			resp, out := confirm(t, pid, tok, 7000, pid)
			codes[i], results[i] = resp.StatusCode, out
		}()
	}
	wg.Wait()
	for i := range codes {
		if codes[i] != 200 || results[i]["approvedAt"] != results[0]["approvedAt"] || results[i]["status"] != "DONE" {
			t.Fatalf("같은 키 응답이 다름: %v %v", codes, results)
		}
	}
	resp, err := http.Get(srv.URL + "/v1/payments/" + pid)
	if err != nil {
		t.Fatal(err)
	}
	var p map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&p)
	if p["status"] != "DONE" {
		t.Fatalf("%v", p)
	}
	// 취소도 멱등
	for i := 0; i < 2; i++ {
		resp, out := post(t, "/v1/payments/"+pid+"/cancel", map[string]any{"reason": "REFUNDED", "amount": 7000}, map[string]string{"Idempotency-Key": "refund-" + pid})
		if resp.StatusCode != 200 || out["status"] != "CANCELED" {
			t.Fatalf("취소 %d %v", resp.StatusCode, out)
		}
	}
}

func TestPG6_ExpiredSession(t *testing.T) {
	pid, sid := session(t, 1000)
	resp, _ := post(t, "/v1/sessions/"+sid+"/expire", nil, nil)
	if resp.StatusCode != 204 {
		t.Fatalf("expire %d", resp.StatusCode)
	}
	u := authorize(t, sid, "approve")
	if u.Path != "/payments/fail" || u.Query().Get("code") != "SESSION_EXPIRED" || u.Query().Get("paymentId") != pid {
		t.Fatalf("만료 세션 승인 → %s", u)
	}
	if r, _ := http.Get(srv.URL + "/pg/checkout/" + sid); r.StatusCode != 410 {
		t.Fatal("만료 세션 결제창은 만료 안내")
	}
	if resp, _ := confirm(t, pid, "any", 1000, pid); resp.StatusCode != 400 {
		t.Fatal("만료 세션 승인 API가 성공함")
	}
}

func TestFaultRetryAfter503(t *testing.T) {
	saved := s.Fault
	s.Fault = pg.Fault{FailRate: 1}
	defer func() { s.Fault = saved }()
	pid, sid := session(t, 1000)
	tok := authorize(t, sid, "approve").Query().Get("pgToken")
	if resp, _ := confirm(t, pid, tok, 1000, pid); resp.StatusCode != 503 {
		t.Fatalf("장애 주입 %d", resp.StatusCode)
	}
	s.Fault = saved
	// 503은 저장하지 않으므로 같은 키·토큰으로 재시도하면 승인된다
	if resp, _ := confirm(t, pid, tok, 1000, pid); resp.StatusCode != 200 {
		t.Fatalf("재시도 %d", resp.StatusCode)
	}
}
