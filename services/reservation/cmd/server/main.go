package main

import (
	"context"
	"os"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/authn"
	"seatline/kit/dbx"
	"seatline/kit/env"
	"seatline/kit/httpx"
	"seatline/kit/kafkax"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/kit/otelx"
	"seatline/reservation/internal/admission"
	"seatline/reservation/internal/api"
	"seatline/reservation/internal/catalogclient"
	"seatline/reservation/internal/outbox"
	"seatline/reservation/internal/paymentclient"
	"seatline/reservation/internal/reservation"
)

func main() {
	var e env.Reader
	service := e.Required("SERVICE_NAME")
	dbURL := e.Required("DATABASE_URL")
	jwks := e.Required("USER_JWKS_URL")
	brokers := e.List("KAFKA_BROKERS", "")
	if len(brokers) == 0 {
		e.Required("KAFKA_BROKERS")
	}
	port := e.String("PORT", "8080")
	cfg := reservation.Config{
		HoldTTL:            e.Duration("HOLD_TTL", 5*time.Minute),
		MaxSeats:           e.Int("MAX_SEATS_PER_RESERVATION", 4),
		MaxPaymentFailures: e.Int("MAX_PAYMENT_FAILURES", 3),
		AdmissionRequired:  e.Bool("ADMISSION_REQUIRED", true),
	}
	queueURL := e.String("QUEUE_INTERNAL_URL", "http://queue.seatline:8080")
	paymentURL := e.String("PAYMENT_URL", "http://payment.seatline:8080")
	pollEvery := e.Duration("OUTBOX_POLL_INTERVAL", 200*time.Millisecond)
	catalogURL := e.String("CATALOG_INTERNAL_URL", "http://event-catalog.seatline:8080")
	log := logx.New(service)
	e.MustValid(log)

	ctx := context.Background()
	defer otelx.Setup(ctx, service)()
	pool, err := dbx.Open(ctx, dbURL, 20)
	if err != nil {
		log.Error("db", "err", err.Error())
		os.Exit(1)
	}
	defer pool.Close()
	kc, err := kgo.NewClient(kgo.SeedBrokers(brokers...), kgo.ClientID(service), kgo.ProducerLinger(5*time.Millisecond))
	if err != nil {
		log.Error("kafka", "err", err.Error())
		os.Exit(1)
	}
	defer kc.Close()

	reg := httpx.Registry()
	svc := &reservation.Service{Pool: pool, Catalog: catalogclient.New(catalogURL), Cfg: cfg, Log: log, M: reservation.NewMetrics(reg), Now: kst.Now,
		Payments: paymentclient.New(paymentURL), Admission: admission.New(queueURL)}
	// 예매 Saga 컨슈머(그룹 reservation-saga): 결제 결과와 만료 요청
	sagaClient, err := kgo.NewClient(kgo.SeedBrokers(brokers...), kgo.ClientID(service), kgo.ConsumerGroup("reservation-saga"),
		kgo.ConsumeTopics("payment.completed", "payment.failed", "reservation.expire-requested"),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()), kgo.DisableAutoCommit())
	if err != nil {
		log.Error("kafka consumer", "err", err.Error())
		os.Exit(1)
	}
	defer sagaClient.Close()
	saga := &kafkax.Consumer{Client: sagaClient, Log: log, Metrics: kafkax.NewConsumerMetrics(reg), Handle: svc.HandleEvent, Retries: 5, Group: "reservation-saga"}
	relay := &outbox.Relay{Pool: pool, Kafka: kc, Log: log, Metrics: outbox.NewMetrics(reg), Interval: pollEvery, Batch: 100}

	r := chi.NewRouter()
	r.Use(httpx.Middleware(service, log, httpx.NewMetrics(reg)))
	httpx.Mount(r, reg, map[string]httpx.Check{
		"db":    func(ctx context.Context) error { return pool.Ping(ctx) },
		"kafka": func(ctx context.Context) error { return kc.Ping(ctx) },
	})
	(&api.API{S: svc, Log: log, Auth: authn.Require(authn.NewJWKS(jwks), "seatline-user", "seatline")}).Routes(r)
	if err := httpx.Run(ctx, log, ":"+port, r, relay.Run, saga.Run); err != nil {
		log.Error("server", "err", err.Error())
		os.Exit(1)
	}
}
