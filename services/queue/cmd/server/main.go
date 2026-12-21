package main

import (
	"context"
	"os"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/redis/go-redis/v9"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/authn"
	"seatline/kit/env"
	"seatline/kit/httpx"
	"seatline/kit/logx"
	"seatline/kit/otelx"
	"seatline/queue/internal/api"
	"seatline/queue/internal/queue"
	"seatline/queue/internal/token"
)

func main() {
	var e env.Reader
	service := e.Required("SERVICE_NAME")
	redisURL := e.Required("REDIS_URL")
	jwks := e.Required("USER_JWKS_URL")
	keyPath := e.String("ADMISSION_PRIVATE_KEY_PATH", "/secrets/admission/private.pem")
	brokers := e.List("KAFKA_BROKERS", "")
	if len(brokers) == 0 {
		e.Required("KAFKA_BROKERS")
	}
	cfg := queue.Config{
		AdmitRate:    e.Int("ADMIT_RATE", 50),
		AdmissionTTL: e.Duration("ADMISSION_TTL", 10*time.Minute),
		HeartbeatTTL: e.Duration("HEARTBEAT_TTL", 60*time.Second),
	}
	port := e.String("PORT", "8080")
	log := logx.New(service)
	e.MustValid(log)
	ctx := context.Background()
	defer otelx.Setup(ctx, service)()
	signer, err := token.Load(keyPath)
	if err != nil {
		log.Error("입장 토큰 키", "path", keyPath, "err", err.Error())
		os.Exit(1)
	}
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		log.Error("redis url", "err", err.Error())
		os.Exit(1)
	}
	rdb := redis.NewClient(opt)
	defer func() { _ = rdb.Close() }()
	kc, err := kgo.NewClient(kgo.SeedBrokers(brokers...), kgo.ClientID(service))
	if err != nil {
		log.Error("kafka", "err", err.Error())
		os.Exit(1)
	}
	defer kc.Close()
	reg := httpx.Registry()
	svc := queue.New(rdb, signer, kc, cfg, log, queue.NewMetrics(reg))
	r := chi.NewRouter()
	r.Use(httpx.Middleware(service, log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, map[string]httpx.Check{
		"redis": func(ctx context.Context) error { return rdb.Ping(ctx).Err() },
		"kafka": func(ctx context.Context) error { return kc.Ping(ctx) },
	})
	(&api.API{S: svc, Log: log, Auth: authn.Require(authn.NewJWKS(jwks), "seatline-user", "seatline")}).Routes(r)
	log.Info("queue", "admit_rate", cfg.AdmitRate)
	if err := httpx.Run(ctx, log, ":"+port, r, svc.RunAdmitter); err != nil {
		log.Error("server", "err", err.Error())
		os.Exit(1)
	}
}
