//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"io"
	"sync"
	"testing"

	"github.com/testcontainers/testcontainers-go"
	tcpg "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/expiry-worker/internal/expiry"
	"seatline/kit/contract"
	"seatline/kit/dbx"
	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kafkax"
	"seatline/kit/logx"
)

type fakeProducer struct {
	mu   sync.Mutex
	recs []*kgo.Record
}

func (f *fakeProducer) ProduceSync(_ context.Context, rs ...*kgo.Record) kgo.ProduceResults {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.recs = append(f.recs, rs...)
	out := make(kgo.ProduceResults, len(rs))
	for i, r := range rs {
		out[i] = kgo.ProduceResult{Record: r}
	}
	return out
}

// X1: HELD·만료만, 최대 배치 수
// X1(+K1 발행 스키마)
func TestX1_FindExpiredHeldOnly(t *testing.T) {
	ctx := context.Background()
	pg, err := tcpg.Run(ctx, "postgres:17", tcpg.BasicWaitStrategies())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = testcontainers.TerminateContainer(pg) }()
	url, _ := pg.ConnectionString(ctx, "sslmode=disable")
	pool, err := dbx.Open(ctx, url, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	// reservation 스키마 중 필요한 열만
	_, err = pool.Exec(ctx, `CREATE TABLE reservations (id uuid PRIMARY KEY, status text NOT NULL, hold_expires_at timestamptz NOT NULL)`)
	if err != nil {
		t.Fatal(err)
	}
	ins := func(status, interval string) string {
		id := ids.New()
		if _, err := pool.Exec(ctx, `INSERT INTO reservations VALUES ($1, $2, now() + $3::interval)`, id, status, interval); err != nil {
			t.Fatal(err)
		}
		return id
	}
	want := map[string]bool{ins("HELD", "-10 seconds"): true, ins("HELD", "-1 minute"): true, ins("HELD", "-2 minutes"): true}
	ins("HELD", "1 minute")       // 아직
	ins("CONFIRMED", "-1 minute") // 다른 상태
	ins("CANCELLED", "-1 minute") // 다른 상태
	p := &fakeProducer{}
	w := &expiry.Worker{Pool: pool, Kafka: p, Log: logx.NewWriter(io.Discard, "x"), Batch: 2, Counter: expiry.NewCounter(httpx.Registry())}
	n, err := w.Once(ctx)
	if err != nil || n != 2 {
		t.Fatalf("배치 2: %d %v", n, err)
	}
	w.Batch = 500
	n, _ = w.Once(ctx)
	if n != 3 {
		t.Fatalf("전체 %d", n)
	}
	v := contract.New(contract.RepoEventsDir())
	for _, r := range p.recs {
		if err := v.Validate(r.Value); err != nil { // K1: 발행 이벤트 스키마
			t.Fatal(err)
		}
		var env kafkax.Envelope
		_ = json.Unmarshal(r.Value, &env)
		var d struct{ ReservationID, HoldExpiresAt string }
		_ = json.Unmarshal(env.Data, &d)
		if !want[d.ReservationID] || string(r.Key) != d.ReservationID || env.Type != expiry.Topic || env.Source != "expiry-worker" {
			t.Fatalf("잘못된 발행 %s %+v", r.Key, env)
		}
	}
}
