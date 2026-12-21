// Package outbox: 같은 DB 트랜잭션으로 기록한 이벤트를 Kafka로 발행하는 폴링 relay(docs/data-model.md).
// 발행 성공 뒤 published_at을 표시하므로 중복 발행이 있을 수 있고, 컨슈머 inbox가 막는다.
package outbox

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/twmb/franz-go/pkg/kgo"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"

	"seatline/kit/kafkax"
	"seatline/reservation/internal/store"
)

// Add는 트랜잭션 안에서 이벤트를 outbox에 넣는다. ctx의 traceparent를 함께 저장해 발행 때 이어 붙인다.
func Add(ctx context.Context, q *store.Queries, topic, key, source string, data any) (kafkax.Envelope, error) {
	env, err := kafkax.NewEnvelope(topic, source, data)
	if err != nil {
		return env, err
	}
	b, err := json.Marshal(env)
	if err != nil {
		return env, err
	}
	carrier := propagation.MapCarrier{}
	otel.GetTextMapPropagator().Inject(ctx, carrier)
	return env, q.InsertOutbox(ctx, store.InsertOutboxParams{ID: env.ID, Topic: topic, Key: key, Payload: b, Traceparent: carrier["traceparent"]})
}

type Metrics struct {
	Pending prometheus.Gauge
	Lag     prometheus.Histogram
}

func NewMetrics(reg prometheus.Registerer) *Metrics {
	m := &Metrics{
		Pending: prometheus.NewGauge(prometheus.GaugeOpts{Name: "outbox_pending", Help: "발행 대기 outbox 수"}),
		Lag: prometheus.NewHistogram(prometheus.HistogramOpts{Name: "outbox_publish_lag_seconds", Help: "outbox 기록부터 발행까지",
			Buckets: []float64{.05, .1, .25, .5, 1, 2.5, 5, 10, 30}}),
	}
	reg.MustRegister(m.Pending, m.Lag)
	return m
}

type Relay struct {
	Pool     *pgxpool.Pool
	Kafka    *kgo.Client
	Log      *slog.Logger
	Metrics  *Metrics
	Interval time.Duration
	Batch    int32
}

func (r *Relay) Run(ctx context.Context) {
	t := time.NewTicker(r.Interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		for {
			n, err := r.Once(ctx)
			if err != nil {
				if ctx.Err() == nil {
					r.Log.WarnContext(ctx, "outbox relay", "err", err.Error())
				}
				break
			}
			if n < int(r.Batch) {
				break
			}
		}
		if c, err := store.New(r.Pool).CountPendingOutbox(ctx); err == nil {
			r.Metrics.Pending.Set(float64(c))
		}
	}
}

// Once는 미발행 이벤트를 created_at 순으로 최대 Batch건 잠그고 발행한 뒤 표시한다.
func (r *Relay) Once(ctx context.Context) (int, error) {
	tx, err := r.Pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := store.New(tx)
	rows, err := q.LockPendingOutbox(ctx, r.Batch)
	if err != nil || len(rows) == 0 {
		return 0, err
	}
	recs := make([]*kgo.Record, len(rows))
	ids := make([]string, len(rows))
	for i, o := range rows {
		rec := &kgo.Record{Topic: o.Topic, Key: []byte(o.Key), Value: o.Payload}
		pctx := otel.GetTextMapPropagator().Extract(ctx, propagation.MapCarrier{"traceparent": o.Traceparent})
		kafkax.Inject(pctx, rec)
		recs[i], ids[i] = rec, o.ID
	}
	pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := r.Kafka.ProduceSync(pctx, recs...).FirstErr(); err != nil {
		return 0, err
	}
	if err := q.MarkOutboxPublished(ctx, ids); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	now := time.Now()
	for _, o := range rows {
		r.Metrics.Lag.Observe(now.Sub(o.CreatedAt).Seconds())
	}
	return len(rows), nil
}
