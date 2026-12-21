//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/redpanda"
	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/event-catalog/internal/catalog"
	"seatline/kit/httpx"
	"seatline/kit/kafkax"
	"seatline/kit/logx"
	"seatline/kit/seeddata"
)

// 파일 이름 zz_: Redis 전체를 비우므로 이 패키지에서 마지막에 실행한다.
// C6: Redis를 비운 뒤 compacted event.seats 를 처음부터 읽어 캐시를 복원
func TestC6_RebuildFromCompactedTopic(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	rp, err := redpanda.Run(ctx, "docker.redpanda.com/redpandadata/redpanda:v24.3.6")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = testcontainers.TerminateContainer(rp) }()
	broker, _ := rp.KafkaSeedBroker(ctx)
	cl, _ := kgo.NewClient(kgo.SeedBrokers(broker))
	defer cl.Close()
	if _, err := kadm.NewClient(cl).CreateTopic(ctx, 6, 1, map[string]*string{"cleanup.policy": ptr("compact")}, "event.seats"); err != nil {
		t.Fatal(err)
	}
	show := evs[4].Shows[0].ID // 다른 테스트가 건드리지 않는 회차
	seats := seeddata.Seats(show)
	// 좌석 3개: HELD(v1) → SOLD(v2), 1개는 HELD(v1) → AVAILABLE(v2)
	var recs []*kgo.Record
	add := func(s seeddata.Seat, state string, v int64) {
		env, _ := kafkax.NewEnvelope("event.seats", "reservation", catalog.SeatEvent{ShowID: show, SeatID: s.ID, Zone: s.Zone, Grade: s.Grade, State: state, Version: v})
		b, _ := json.Marshal(env)
		recs = append(recs, &kgo.Record{Topic: "event.seats", Key: []byte(s.ID), Value: b})
	}
	for _, s := range seats[:3] {
		add(s, "HELD", 1)
		add(s, "SOLD", 2)
	}
	add(seats[3], "HELD", 1)
	add(seats[3], "AVAILABLE", 2)
	if err := cl.ProduceSync(ctx, recs...).FirstErr(); err != nil {
		t.Fatal(err)
	}
	// 캐시를 비운다(전체 flush)
	if err := rdb.FlushDB(ctx).Err(); err != nil {
		t.Fatal(err)
	}
	s2 := catalog.New(svc.Q, svc.Cache, logx.NewWriter(io.Discard, "event-catalog"))
	go s2.RunSeatSync(ctx, []string{broker}, kafkax.NewConsumerMetrics(httpx.Registry()), true)
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		st, _ := s2.Cache.States(ctx, show)
		left, _ := s2.Cache.Left(ctx, []string{show})
		if st[seats[0].ID] == "SOLD" && st[seats[2].ID] == "SOLD" && st[seats[3].ID] == "AVAILABLE" {
			total := left[show]["VIP"] + left[show]["R"] + left[show]["S"]
			if total != 997 {
				t.Fatalf("잔여 %d(997이어야 함)", total)
			}
			if ok, _ := s2.Cache.Ready(ctx); !ok {
				t.Fatal("ready 표시 없음")
			}
			return
		}
		time.Sleep(300 * time.Millisecond)
	}
	t.Fatal("캐시가 복원되지 않음")
}

func ptr(s string) *string { return &s }
