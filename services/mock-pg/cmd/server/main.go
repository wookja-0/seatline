package main

import (
	"context"
	"os"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/redis/go-redis/v9"

	"seatline/kit/env"
	"seatline/kit/httpx"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/kit/otelx"
	"seatline/mock-pg/internal/pg"
)

func main() {
	var e env.Reader
	service := e.Required("SERVICE_NAME")
	redisURL := e.Required("REDIS_URL")
	port := e.String("PORT", "8080")
	failRate := e.Float("CONFIRM_FAIL_RATE", 0)
	latency := e.Int("CONFIRM_LATENCY_MS", 0)
	origins := e.List("ALLOWED_REDIRECT_ORIGINS", "http://localhost")
	ttl := e.Duration("SESSION_TTL", 5*time.Minute)
	log := logx.New(service)
	e.MustValid(log)
	ctx := context.Background()
	defer otelx.Setup(ctx, service)()
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		log.Error("redis url", "err", err.Error())
		os.Exit(1)
	}
	rdb := redis.NewClient(opt)
	defer func() { _ = rdb.Close() }()
	reg := httpx.Registry()
	s := &pg.Server{Store: &pg.Store{R: rdb}, Log: log, Fault: pg.Fault{FailRate: failRate, Latency: time.Duration(latency) * time.Millisecond},
		AllowedOrigins: origins, SessionTTL: ttl, TokenTTL: 10 * time.Minute, Now: kst.Now, Confirms: pg.NewCounter(reg)}
	r := chi.NewRouter()
	r.Use(httpx.Middleware(service, log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, map[string]httpx.Check{"redis": func(ctx context.Context) error { return rdb.Ping(ctx).Err() }})
	s.Routes(r)
	log.Info("mock-pg", "fail_rate", failRate, "latency_ms", latency, "origins", origins)
	if err := httpx.Run(ctx, log, ":"+port, r); err != nil {
		log.Error("server", "err", err.Error())
		os.Exit(1)
	}
}
