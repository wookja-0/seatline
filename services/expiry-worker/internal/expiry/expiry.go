// Package expiry: 만료된 HELD 예약을 찾아 reservation.expire-requested 를 발행한다(docs/domain-flows.md "선점 만료").
// reservation_db 를 읽기 전용 계정으로 조회한다. 같은 예약에 여러 번 발행돼도 reservation이 상태를 보고 무시한다.
package expiry

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/kafkax"
	"seatline/kit/kst"
)

const Topic = "reservation.expire-requested"

type Producer interface {
	ProduceSync(ctx context.Context, rs ...*kgo.Record) kgo.ProduceResults
}

type Worker struct {
	Pool     *pgxpool.Pool
	Kafka    Producer
	Log      *slog.Logger
	Interval time.Duration
	Batch    int
	Counter  prometheus.Counter
}

func NewCounter(reg prometheus.Registerer) prometheus.Counter {
	c := prometheus.NewCounter(prometheus.CounterOpts{Name: "expiry_requested_total", Help: "발행한 만료 요청 수"})
	reg.MustRegister(c)
	return c
}

type Expired struct {
	ReservationID string
	HoldExpiresAt time.Time
}

// Find: status='HELD' AND hold_expires_at < now(), 최대 Batch건
func (w *Worker) Find(ctx context.Context) ([]Expired, error) {
	rows, err := w.Pool.Query(ctx, `SELECT id::text, hold_expires_at FROM reservations
		WHERE status = 'HELD' AND hold_expires_at < now() ORDER BY hold_expires_at LIMIT $1`, w.Batch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Expired
	for rows.Next() {
		var e Expired
		if err := rows.Scan(&e.ReservationID, &e.HoldExpiresAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (w *Worker) Once(ctx context.Context) (int, error) {
	list, err := w.Find(ctx)
	if err != nil || len(list) == 0 {
		return 0, err
	}
	recs := make([]*kgo.Record, 0, len(list))
	for _, e := range list {
		env, err := kafkax.NewEnvelope(Topic, "expiry-worker", map[string]string{"reservationId": e.ReservationID, "holdExpiresAt": kst.Format(e.HoldExpiresAt)})
		if err != nil {
			return 0, err
		}
		b, _ := json.Marshal(env)
		r := &kgo.Record{Topic: Topic, Key: []byte(e.ReservationID), Value: b}
		kafkax.Inject(ctx, r)
		recs = append(recs, r)
	}
	if err := w.Kafka.ProduceSync(ctx, recs...).FirstErr(); err != nil {
		return 0, err
	}
	w.Counter.Add(float64(len(recs)))
	w.Log.InfoContext(ctx, "expire requested", "count", len(recs))
	return len(recs), nil
}

func (w *Worker) Run(ctx context.Context) {
	t := time.NewTicker(w.Interval)
	defer t.Stop()
	for {
		if _, err := w.Once(ctx); err != nil && ctx.Err() == nil {
			w.Log.WarnContext(ctx, "expiry", "err", err.Error())
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
