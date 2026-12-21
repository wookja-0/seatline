package main

import (
	"context"
	"os"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/expiry-worker/internal/expiry"
	"seatline/kit/dbx"
	"seatline/kit/env"
	"seatline/kit/httpx"
	"seatline/kit/logx"
	"seatline/kit/otelx"
)

func main() {
	var e env.Reader
	service := e.Required("SERVICE_NAME")
	dbURL := e.Required("DATABASE_URL")
	brokers := e.List("KAFKA_BROKERS", "")
	if len(brokers) == 0 {
		e.Required("KAFKA_BROKERS")
	}
	interval := e.Duration("EXPIRY_INTERVAL", 60*time.Second)
	batch := e.Int("EXPIRY_BATCH", 500)
	port := e.String("PORT", "8080")
	log := logx.New(service)
	e.MustValid(log)
	ctx := context.Background()
	defer otelx.Setup(ctx, service)()
	pool, err := dbx.Open(ctx, dbURL, 2)
	if err != nil {
		log.Error("db", "err", err.Error())
		os.Exit(1)
	}
	defer pool.Close()
	kc, err := kgo.NewClient(kgo.SeedBrokers(brokers...), kgo.ClientID(service))
	if err != nil {
		log.Error("kafka", "err", err.Error())
		os.Exit(1)
	}
	defer kc.Close()
	reg := httpx.Registry()
	w := &expiry.Worker{Pool: pool, Kafka: kc, Log: log, Interval: interval, Batch: batch, Counter: expiry.NewCounter(reg)}
	r := chi.NewRouter()
	r.Use(httpx.Middleware(service, log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, map[string]httpx.Check{
		"db":    func(ctx context.Context) error { return pool.Ping(ctx) },
		"kafka": func(ctx context.Context) error { return kc.Ping(ctx) },
	})
	log.Info("expiry worker", "interval", interval.String(), "batch", batch)
	if err := httpx.Run(ctx, log, ":"+port, r, w.Run); err != nil {
		log.Error("server", "err", err.Error())
		os.Exit(1)
	}
}
