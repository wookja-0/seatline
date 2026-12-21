//go:build integration

package integration

import (
	"context"
	"testing"

	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/contract"
)

// K1: 다른 테스트가 실제로 outbox에 남긴 이벤트(reservation 발행 전부)가 스키마를 통과한다.
// 파일 이름 zz_ 로 이 패키지에서 마지막에 실행된다.
func TestK1_OutboxPayloadsMatchSchemas(t *testing.T) {
	v := contract.New(contract.RepoEventsDir())
	rows, err := pool.Query(context.Background(), `SELECT topic, payload FROM outbox WHERE topic NOT LIKE 'rv5.%'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seen := map[string]int{}
	for rows.Next() {
		var topic string
		var payload []byte
		_ = rows.Scan(&topic, &payload)
		seen[topic]++
		if err := v.Validate(payload); err != nil {
			t.Errorf("%s: %v", topic, err)
		}
	}
	for _, want := range []string{"reservation.held", "reservation.confirmed", "reservation.cancelled", "payment.refund-requested", "event.seats"} {
		if seen[want] == 0 {
			t.Errorf("%s 를 발행한 테스트가 없음", want)
		}
	}
	t.Logf("검증한 이벤트 %v", seen)
}

// K2: 예시 이벤트를 컨슈머에 넣으면 오류 없이 처리된다(없는 예약은 무시)
func TestK2_ConsumeExamples(t *testing.T) {
	ex, err := contract.Examples(contract.RepoEventsDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, typ := range []string{"payment.completed", "payment.failed", "reservation.expire-requested"} {
		if _, err := svc.HandleEvent(context.Background(), &kgo.Record{Topic: typ, Value: ex[typ]}); err != nil {
			t.Errorf("%s: %v", typ, err)
		}
	}
}
