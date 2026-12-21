//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/redpanda"
	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kafkax"
	"seatline/kit/logx"
	"seatline/reservation/internal/outbox"
	"seatline/reservation/internal/store"
)

// RV5: outbox relay — 발행 순서, 실패 후 재발행, 중복 발행 허용
func TestRV5_OutboxRelay(t *testing.T) {
	ctx := context.Background()
	rp, err := redpanda.Run(ctx, "docker.redpanda.com/redpandadata/redpanda:v24.3.6")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = testcontainers.TerminateContainer(rp) }()
	broker, _ := rp.KafkaSeedBroker(ctx)
	const topic = "rv5.test"
	adm, _ := kgo.NewClient(kgo.SeedBrokers(broker))
	if _, err := kadm.NewClient(adm).CreateTopic(ctx, 3, 1, nil, topic); err != nil {
		t.Fatal(err)
	}
	adm.Close()

	// 이전 테스트가 남긴 outbox는 발행된 것으로 표시(이 테스트 키만 본다)
	_, _ = pool.Exec(ctx, `UPDATE outbox SET published_at = now() WHERE published_at IS NULL`)
	key := ids.New()
	var want []string
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		for i := 0; i < 5; i++ {
			env, err := outbox.Add(ctx, store.New(tx), topic, key, "reservation", map[string]int{"seq": i})
			if err != nil {
				return err
			}
			want = append(want, env.ID)
			time.Sleep(2 * time.Millisecond) // created_at 순서
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	log := logx.NewWriter(io.Discard, "reservation")
	m := outbox.NewMetrics(httpx.Registry())

	// 1) 브로커에 닿지 않으면 실패하고 미발행으로 남는다
	bad, _ := kgo.NewClient(kgo.SeedBrokers("127.0.0.1:1"), kgo.RecordDeliveryTimeout(2*time.Second))
	r := &outbox.Relay{Pool: pool, Kafka: bad, Log: log, Metrics: m, Batch: 100}
	if _, err := r.Once(ctx); err == nil {
		t.Fatal("브로커 없이 발행이 성공함")
	}
	bad.Close()
	var pending int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE key = $1 AND published_at IS NULL`, key).Scan(&pending)
	if pending != 5 {
		t.Fatalf("실패 후 미발행 %d(5여야 함)", pending)
	}

	// 2) 브로커가 살아나면 다시 발행
	good, _ := kgo.NewClient(kgo.SeedBrokers(broker))
	defer good.Close()
	r.Kafka = good
	if n, err := r.Once(ctx); err != nil || n != 5 {
		t.Fatalf("재발행 %d %v", n, err)
	}
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE key = $1 AND published_at IS NULL`, key).Scan(&pending)
	if pending != 0 {
		t.Fatal("발행 표시 안 됨")
	}

	// 3) 같은 키는 한 파티션에 created_at 순서대로
	cons, _ := kgo.NewClient(kgo.SeedBrokers(broker), kgo.ConsumeTopics(topic), kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()))
	defer cons.Close()
	var got []string
	deadline := time.Now().Add(20 * time.Second)
	for len(got) < 5 && time.Now().Before(deadline) {
		fctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		cons.PollFetches(fctx).EachRecord(func(rec *kgo.Record) {
			var env kafkax.Envelope
			_ = json.Unmarshal(rec.Value, &env)
			got = append(got, env.ID)
			if h := headerValue(rec, "content-type"); h != "application/json" {
				t.Errorf("content-type 헤더 %q", h)
			}
		})
		cancel()
	}
	if len(got) != 5 {
		t.Fatalf("받은 이벤트 %d", len(got))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("순서 다름\nwant %v\ngot  %v", want, got)
		}
	}
	// 4) 중복 발행 허용: 표시를 지우고 다시 돌리면 같은 id가 한 번 더 나간다(컨슈머 inbox가 막음)
	_, _ = pool.Exec(ctx, `UPDATE outbox SET published_at = NULL WHERE key = $1`, key)
	if n, _ := r.Once(ctx); n != 5 {
		t.Fatal("재발행 안 됨")
	}
}

func headerValue(r *kgo.Record, k string) string {
	for _, h := range r.Headers {
		if h.Key == k {
			return string(h.Value)
		}
	}
	return ""
}
