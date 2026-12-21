// Package pg: 가짜 PG. 서버 간 API(/v1/*, payment만)와 브라우저 결제창(/pg/*).
package pg

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/prometheus/client_golang/prometheus"

	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kst"
)

type Server struct {
	Store          *Store
	Log            *slog.Logger
	Fault          Fault
	AllowedOrigins []string
	SessionTTL     time.Duration
	TokenTTL       time.Duration
	Now            func() time.Time
	Confirms       *prometheus.CounterVec
}

func NewCounter(reg prometheus.Registerer) *prometheus.CounterVec {
	c := prometheus.NewCounterVec(prometheus.CounterOpts{Name: "pg_confirm_total", Help: "승인 API 결과"}, []string{"result"})
	reg.MustRegister(c)
	for _, r := range []string{"ok", "fail", "duplicate"} {
		c.WithLabelValues(r)
	}
	return c
}

func (s *Server) Routes(r chi.Router) {
	r.Post("/v1/sessions", s.createSession)
	r.Post("/v1/sessions/{id}/expire", s.expireSession)
	r.Post("/v1/payments/confirm", s.confirm)
	r.Post("/v1/payments/{id}/cancel", s.cancel)
	r.Get("/v1/payments/{id}", s.getPayment)
	r.Get("/pg/checkout/{id}", s.checkoutPage)
	r.Post("/pg/checkout/{id}/authorize", s.authorize)
}

var (
	errInvalidToken    = httpx.E(400, "INVALID_TOKEN", "결제 토큰이 올바르지 않거나 만료됐어요.")
	errAmountMismatch  = httpx.E(400, "AMOUNT_MISMATCH", "결제 금액이 세션과 달라요.")
	errInvalidRedirect = httpx.E(400, "INVALID_REDIRECT", "허용되지 않은 리다이렉트 주소예요.")
	errUnavailable     = httpx.E(503, "PG_UNAVAILABLE", "PG 승인 서버가 응답하지 않아요.")
	errNotAuthorized   = httpx.E(409, "NOT_AUTHORIZED", "인증되지 않은 결제예요.")
)

func (s *Server) allowed(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return false
	}
	return slices.Contains(s.AllowedOrigins, u.Scheme+"://"+u.Host)
}

type sessionReq struct {
	PaymentID  string `json:"paymentId"`
	OrderID    string `json:"orderId"`
	OrderName  string `json:"orderName"`
	Amount     int    `json:"amount"`
	Method     string `json:"method"`
	SuccessURL string `json:"successUrl"`
	FailURL    string `json:"failUrl"`
	ExpiresAt  string `json:"expiresAt"`
}

func (s *Server) createSession(w http.ResponseWriter, r *http.Request) {
	var req sessionReq
	if err := httpx.Decode(r, &req); err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	if req.PaymentID == "" || req.Amount <= 0 {
		httpx.Fail(w, r, s.Log, httpx.ErrValidation.With("fields", map[string]string{"paymentId": "필수", "amount": "양수"}))
		return
	}
	if !s.allowed(req.SuccessURL) || !s.allowed(req.FailURL) {
		httpx.Fail(w, r, s.Log, errInvalidRedirect) // PG3: 오픈 리다이렉트 방지
		return
	}
	exp := s.Now().Add(s.SessionTTL)
	if t, err := time.Parse(time.RFC3339, req.ExpiresAt); err == nil && t.Before(exp) {
		exp = t
	}
	x := &Session{SessionID: ids.New(), PaymentID: req.PaymentID, OrderID: req.OrderID, OrderName: req.OrderName, Amount: req.Amount,
		Method: req.Method, SuccessURL: req.SuccessURL, FailURL: req.FailURL, ExpiresAt: exp, Status: "READY"}
	if err := s.Store.Save(r.Context(), x); err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	httpx.JSON(w, 201, map[string]string{"sessionId": x.SessionID, "checkoutUrl": "/pg/checkout/" + x.SessionID})
}

func (s *Server) expireSession(w http.ResponseWriter, r *http.Request) {
	x, err := s.Store.Session(r.Context(), chi.URLParam(r, "id"))
	if errors.Is(err, ErrNotFound) {
		w.WriteHeader(204)
		return
	} else if err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	if x.Status == "READY" || x.Status == "AUTHORIZED" {
		x.Status = "EXPIRED"
		if err := s.Store.Save(r.Context(), x); err != nil {
			httpx.Fail(w, r, s.Log, err)
			return
		}
	}
	w.WriteHeader(204)
}

// idempotent: 같은 Idempotency-Key면 저장된 첫 응답을 그대로 돌려준다. 5xx(일시 장애)는 저장하지 않는다.
func (s *Server) idempotent(w http.ResponseWriter, r *http.Request, metric bool, do func(ctx context.Context) (int, any, error)) {
	key := r.Header.Get("Idempotency-Key")
	if key == "" {
		httpx.Fail(w, r, s.Log, httpx.ErrValidation.With("reason", "Idempotency-Key 헤더가 필요해요."))
		return
	}
	key = r.URL.Path + "|" + key
	unlock, err := s.Store.Lock(r.Context(), key)
	if err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	defer unlock()
	if prev, err := s.Store.Idem(r.Context(), key); err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	} else if prev != nil {
		if metric {
			s.Confirms.WithLabelValues("duplicate").Inc()
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Idempotent-Replayed", "true")
		w.WriteHeader(prev.Status)
		_, _ = w.Write(prev.Body)
		return
	}
	status, body, err := do(r.Context())
	if err != nil {
		var e *httpx.Error
		if !errors.As(err, &e) {
			httpx.Fail(w, r, s.Log, err)
			return
		}
		status, body = e.Status, map[string]any{"error": e}
	}
	b, _ := json.Marshal(body)
	if status < 500 {
		_ = s.Store.SaveIdem(r.Context(), key, IdemResponse{Status: status, Body: b})
	}
	if metric {
		if status == 200 {
			s.Confirms.WithLabelValues("ok").Inc()
		} else {
			s.Confirms.WithLabelValues("fail").Inc()
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(b)
}

type confirmReq struct {
	PaymentID string `json:"paymentId"`
	PgToken   string `json:"pgToken"`
	Amount    int    `json:"amount"`
}

func (s *Server) confirm(w http.ResponseWriter, r *http.Request) {
	var req confirmReq
	if err := httpx.Decode(r, &req); err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	s.idempotent(w, r, true, func(ctx context.Context) (int, any, error) {
		if s.Fault.Apply() { // 장애 주입: 토큰을 쓰기 전에 실패시켜 재시도가 가능하게
			return 0, nil, errUnavailable
		}
		pid, err := s.Store.TakeToken(ctx, req.PgToken)
		if errors.Is(err, ErrNotFound) || (err == nil && pid != req.PaymentID) {
			return 0, nil, errInvalidToken
		} else if err != nil {
			return 0, nil, err
		}
		x, err := s.Store.ByPayment(ctx, req.PaymentID)
		if err != nil {
			return 0, nil, errInvalidToken
		}
		if x.Amount != req.Amount {
			return 0, nil, errAmountMismatch
		}
		if x.Status != "AUTHORIZED" {
			return 0, nil, errNotAuthorized
		}
		x.Status, x.ApprovedAt = "DONE", s.Now()
		if err := s.Store.Save(ctx, x); err != nil {
			return 0, nil, err
		}
		s.Log.InfoContext(ctx, "payment approved", "payment_id", x.PaymentID, "amount", x.Amount)
		return 200, map[string]any{"paymentId": x.PaymentID, "status": "DONE", "approvedAt": kst.Format(x.ApprovedAt)}, nil
	})
}

type cancelReq struct {
	Reason string `json:"reason"`
	Amount int    `json:"amount"`
}

func (s *Server) cancel(w http.ResponseWriter, r *http.Request) {
	var req cancelReq
	if err := httpx.Decode(r, &req); err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	pid := chi.URLParam(r, "id")
	s.idempotent(w, r, false, func(ctx context.Context) (int, any, error) {
		x, err := s.Store.ByPayment(ctx, pid)
		if errors.Is(err, ErrNotFound) {
			return 0, nil, httpx.ErrNotFound
		} else if err != nil {
			return 0, nil, err
		}
		if x.Status != "DONE" && x.Status != "CANCELED" {
			return 0, nil, httpx.E(409, "NOT_APPROVED", "승인된 결제만 취소할 수 있어요.")
		}
		if x.Status == "DONE" {
			x.Status, x.CanceledAt = "CANCELED", s.Now()
			if err := s.Store.Save(ctx, x); err != nil {
				return 0, nil, err
			}
		}
		return 200, map[string]any{"status": "CANCELED", "canceledAt": kst.Format(x.CanceledAt)}, nil
	})
}

func (s *Server) getPayment(w http.ResponseWriter, r *http.Request) {
	x, err := s.Store.ByPayment(r.Context(), chi.URLParam(r, "id"))
	if errors.Is(err, ErrNotFound) {
		httpx.Fail(w, r, s.Log, httpx.ErrNotFound)
		return
	} else if err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	var approved *string
	if !x.ApprovedAt.IsZero() {
		v := kst.Format(x.ApprovedAt)
		approved = &v
	}
	httpx.JSON(w, 200, map[string]any{"paymentId": x.PaymentID, "status": s.status(x), "amount": x.Amount, "approvedAt": approved})
}

// status: 만료 시각이 지난 READY/AUTHORIZED 는 EXPIRED
func (s *Server) status(x *Session) string {
	if (x.Status == "READY" || x.Status == "AUTHORIZED") && !s.Now().Before(x.ExpiresAt) {
		return "EXPIRED"
	}
	return x.Status
}

func redirectTo(base string, q url.Values) string {
	sep := "?"
	if strings.Contains(base, "?") {
		sep = "&"
	}
	return base + sep + q.Encode()
}

var failMessages = map[string]string{
	"USER_CANCELED":   "결제를 취소했어요.",
	"CARD_DECLINED":   "카드사에서 승인을 거절했어요.",
	"LIMIT_EXCEEDED":  "카드 한도를 초과했어요.",
	"SESSION_EXPIRED": "결제 시간이 지났어요.",
}

func (s *Server) authorize(w http.ResponseWriter, r *http.Request) {
	x, err := s.Store.Session(r.Context(), chi.URLParam(r, "id"))
	if errors.Is(err, ErrNotFound) {
		s.renderExpired(w, 404)
		return
	} else if err != nil {
		httpx.Fail(w, r, s.Log, err)
		return
	}
	fail := func(code string) {
		http.Redirect(w, r, redirectTo(x.FailURL, url.Values{"paymentId": {x.PaymentID}, "code": {code}, "message": {failMessages[code]}}), http.StatusSeeOther)
	}
	if s.status(x) != "READY" {
		fail("SESSION_EXPIRED") // PG6: 만료·무효화된 세션은 승인해도 실패로
		return
	}
	// [취소] 버튼은 outcome=cancel 을 함께 보낸다. 선택된 라디오(approve 등)가 먼저 오므로 cancel 이 있으면 취소가 우선
	_ = r.ParseForm()
	outcome := r.PostForm.Get("outcome")
	if slices.Contains(r.PostForm["outcome"], "cancel") {
		outcome = "cancel"
	}
	switch outcome {
	case "approve":
		tok := ids.New()
		if err := s.Store.PutToken(r.Context(), tok, x.PaymentID, s.TokenTTL); err != nil {
			httpx.Fail(w, r, s.Log, err)
			return
		}
		x.Status = "AUTHORIZED"
		if err := s.Store.Save(r.Context(), x); err != nil {
			httpx.Fail(w, r, s.Log, err)
			return
		}
		http.Redirect(w, r, redirectTo(x.SuccessURL, url.Values{"paymentId": {x.PaymentID}, "pgToken": {tok}, "amount": {fmt.Sprint(x.Amount)}}), http.StatusSeeOther)
	case "declined":
		fail("CARD_DECLINED")
	case "limit":
		fail("LIMIT_EXCEEDED")
	default:
		fail("USER_CANCELED")
	}
}
