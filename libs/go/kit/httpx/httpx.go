// Package httpx: JSON 응답, 오류 형식, 공통 미들웨어(메트릭·접근 로그·트레이스·recover), healthz/readyz/metrics.
package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

// Error는 { error: { code, message, details } } (docs/api.md)
type Error struct {
	Status  int            `json:"-"`
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitempty"`
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

func E(status int, code, msg string) *Error { return &Error{Status: status, Code: code, Message: msg} }

func (e *Error) With(k string, v any) *Error {
	c := *e
	c.Details = map[string]any{}
	for kk, vv := range e.Details {
		c.Details[kk] = vv
	}
	c.Details[k] = v
	return &c
}

var (
	ErrValidation   = E(400, "VALIDATION_FAILED", "입력값을 확인해 주세요.")
	ErrUnauthorized = E(401, "UNAUTHENTICATED", "로그인이 필요해요.")
	ErrForbidden    = E(403, "FORBIDDEN", "권한이 없어요.")
	ErrNotFound     = E(404, "NOT_FOUND", "찾을 수 없어요.")
	ErrInternal     = E(500, "INTERNAL", "잠시 문제가 생겼어요.")
)

func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if v != nil {
		_ = json.NewEncoder(w).Encode(v)
	}
}

// Fail은 *Error면 그대로, 그 밖 오류는 500 INTERNAL(로그 남김).
func Fail(w http.ResponseWriter, r *http.Request, log *slog.Logger, err error) {
	var e *Error
	if !errors.As(err, &e) {
		if errors.Is(err, context.DeadlineExceeded) {
			log.ErrorContext(r.Context(), "timeout", "err", err.Error())
		} else {
			log.ErrorContext(r.Context(), "unhandled error", "err", err.Error())
		}
		e = ErrInternal
	}
	JSON(w, e.Status, map[string]any{"error": e})
}

// Decode는 JSON 본문을 읽는다(모르는 필드 거부, 1MB 제한).
func Decode(r *http.Request, v any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return ErrValidation.With("reason", "본문 JSON 형식 오류")
	}
	return nil
}

// Metrics: http_server_requests_seconds{method,route,status}
type Metrics struct{ dur *prometheus.HistogramVec }

func NewMetrics(reg prometheus.Registerer) *Metrics {
	h := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "http_server_requests_seconds",
		Help:    "HTTP 서버 요청 처리 시간",
		Buckets: []float64{.005, .01, .025, .05, .1, .25, .5, 1, 2.5, 5, 10},
	}, []string{"method", "route", "status"})
	reg.MustRegister(h)
	return &Metrics{dur: h}
}

type recorder struct {
	http.ResponseWriter
	status int
}

func (r *recorder) WriteHeader(s int) { r.status = s; r.ResponseWriter.WriteHeader(s) }

var quiet = map[string]bool{"/healthz": true, "/readyz": true, "/metrics": true}

// Middleware: 트레이스(otelhttp) → recover → 메트릭·접근 로그. chi 라우터에 r.Use 로 붙인다.
func Middleware(service string, log *slog.Logger, m *Metrics) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			rec := &recorder{ResponseWriter: w, status: 200}
			defer func() {
				if p := recover(); p != nil {
					log.ErrorContext(r.Context(), "panic", "panic", p)
					JSON(rec, 500, map[string]any{"error": ErrInternal})
				}
				route := chi.RouteContext(r.Context()).RoutePattern()
				if route == "" {
					route = "unmatched"
				}
				m.dur.WithLabelValues(r.Method, route, strconv.Itoa(rec.status)).Observe(time.Since(start).Seconds())
				if !quiet[route] {
					log.InfoContext(r.Context(), "http request", "method", r.Method, "route", route, "status", rec.status,
						"duration_ms", time.Since(start).Milliseconds())
				}
			}()
			next.ServeHTTP(rec, r)
		})
		return otelhttp.NewHandler(inner, service, otelhttp.WithFilter(func(r *http.Request) bool { return !quiet[r.URL.Path] }),
			otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string { return r.Method + " " + r.URL.Path }))
	}
}

// Check는 readyz 의존성 확인 함수.
type Check func(ctx context.Context) error

// Mount는 /healthz, /readyz, /metrics 와 404·405 오류 형식을 붙인다.
func Mount(r chi.Router, reg *prometheus.Registry, checks map[string]Check) {
	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) { JSON(w, 200, map[string]string{"status": "ok"}) })
	r.Get("/readyz", func(w http.ResponseWriter, req *http.Request) {
		ctx, cancel := context.WithTimeout(req.Context(), 2*time.Second)
		defer cancel()
		res := map[string]bool{}
		ok := true
		for name, c := range checks {
			res[name] = c(ctx) == nil
			ok = ok && res[name]
		}
		status, s := 200, "ok"
		if !ok {
			status, s = 503, "unavailable"
		}
		JSON(w, status, map[string]any{"status": s, "checks": res})
	})
	r.Handle("/metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
	r.NotFound(func(w http.ResponseWriter, _ *http.Request) { JSON(w, 404, map[string]any{"error": ErrNotFound}) })
	r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) { JSON(w, 404, map[string]any{"error": ErrNotFound}) })
}

// Registry는 Go·프로세스 기본 메트릭이 들어 있는 레지스트리.
func Registry() *prometheus.Registry {
	reg := prometheus.NewRegistry()
	reg.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	return reg
}

// Client는 트레이스 헤더를 전파하는 HTTP 클라이언트.
func Client(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout, Transport: otelhttp.NewTransport(http.DefaultTransport)}
}
