package main

import (
	"context"
	"net/http"
	"os"

	"github.com/go-chi/chi/v5"
	"github.com/redis/go-redis/v9"

	"seatline/event-catalog/internal/api"
	"seatline/event-catalog/internal/catalog"
	"seatline/event-catalog/internal/store"
	"seatline/kit/dbx"
	"seatline/kit/env"
	"seatline/kit/httpx"
	"seatline/kit/kafkax"
	"seatline/kit/logx"
	"seatline/kit/otelx"
)

func main() {
	var e env.Reader
	service := e.Required("SERVICE_NAME")
	dbURL := e.Required("DATABASE_URL")
	redisURL := e.Required("REDIS_URL")
	brokers := e.List("KAFKA_BROKERS", "")
	if len(brokers) == 0 {
		e.Required("KAFKA_BROKERS")
	}
	port := e.String("PORT", "8080")
	rebuild := e.Bool("SEAT_CACHE_REBUILD_ON_START", true)
	version := e.String("APP_VERSION", "v1") // canary 실습: 응답 헤더 x-catalog-version(docs/istio.md 8)
	log := logx.New(service)
	e.MustValid(log)

	ctx := context.Background()
	shutdown := otelx.Setup(ctx, service)
	defer shutdown()

	pool, err := dbx.Open(ctx, dbURL, 10)
	if err != nil {
		log.Error("db", "err", err.Error())
		os.Exit(1)
	}
	defer pool.Close()
	ropt, err := redis.ParseURL(redisURL)
	if err != nil {
		log.Error("redis url", "err", err.Error())
		os.Exit(1)
	}
	rdb := redis.NewClient(ropt)
	defer func() { _ = rdb.Close() }()

	reg := httpx.Registry()
	svc := catalog.New(store.New(pool), &catalog.Cache{R: rdb}, log)
	r := chi.NewRouter()
	r.Use(httpx.Middleware(service, log, httpx.NewMetrics(reg)))
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("x-catalog-version", version)
			next.ServeHTTP(w, r)
		})
	})
	httpx.Mount(r, reg, map[string]httpx.Check{
		"db":    func(ctx context.Context) error { return pool.Ping(ctx) },
		"redis": func(ctx context.Context) error { return rdb.Ping(ctx).Err() },
		"cache": func(ctx context.Context) error {
			if ok, err := svc.Cache.Ready(ctx); err != nil || !ok {
				return context.Canceled
			}
			return nil
		},
	})
	(&api.API{S: svc, Log: log}).Routes(r)
	cm := kafkax.NewConsumerMetrics(reg)
	if err := httpx.Run(ctx, log, ":"+port, r, func(ctx context.Context) { svc.RunSeatSync(ctx, brokers, cm, rebuild) }); err != nil {
		log.Error("server", "err", err.Error())
		os.Exit(1)
	}
}
