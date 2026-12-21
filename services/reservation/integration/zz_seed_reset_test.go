//go:build integration

package integration

import (
	"context"
	"testing"

	"seatline/kit/ids"
	"seatline/kit/seeddata"
	"seatline/reservation/cmd/seed/seedlib"
	"seatline/reservation/internal/store"
)

// 파일 이름 zz_: 예약을 모두 지우므로 이 패키지의 마지막에 돈다.
func TestSeedReset(t *testing.T) {
	ctx := context.Background()
	s := seat(0, "B", "J", 14)
	var v struct{ ID string }
	if c := call(t, "POST", "/api/reservations", ids.New(), map[string]any{"showId": evs[0].Shows[0].ID, "seatIds": []string{s.ID}}, &v); c != 201 {
		t.Fatalf("선점 %d", c)
	}
	q := store.New(pool)
	before, _ := q.GetSeatStates(ctx, []string{s.ID})
	n, err := seedlib.Reset(ctx, pool, now0)
	if err != nil || n == 0 {
		t.Fatalf("reset %d %v", n, err)
	}
	after, _ := q.GetSeatStates(ctx, []string{s.ID})
	if after[0].State != "AVAILABLE" || after[0].ReservationID != nil || after[0].Version != before[0].Version+1 {
		t.Fatalf("좌석 %+v → %+v", before[0], after[0])
	}
	var left, avail int
	must(pool.QueryRow(ctx, `SELECT count(*) FROM reservations`).Scan(&left))
	must(pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE topic = 'event.seats' AND key = $1 AND payload->'data'->>'state' = 'AVAILABLE'`, s.ID).Scan(&avail))
	if left != 0 || avail != 1 {
		t.Fatalf("예약 %d건 남음, AVAILABLE 이벤트 %d건", left, avail)
	}
	sold := seeddata.Seats(evs[3].Shows[0].ID)[0] // 매진 공연은 그대로
	st, _ := q.GetSeatStates(ctx, []string{sold.ID})
	if st[0].State != "SOLD" {
		t.Fatalf("매진 좌석 %+v", st[0])
	}
}

func TestSeedDemo(t *testing.T) {
	ctx := context.Background()
	if _, err := seedlib.Reset(ctx, pool, now0); err != nil {
		t.Fatal(err)
	}
	n, err := seedlib.Demo(ctx, pool, now0)
	if err != nil || n != 1147 {
		t.Fatalf("demo %d %v", n, err)
	}
	var left int
	must(pool.QueryRow(ctx, `SELECT count(*) FROM seat_states WHERE show_id = $1 AND state = 'AVAILABLE'`, evs[0].Shows[0].ID).Scan(&left))
	if left != 312 {
		t.Fatalf("1회차 잔여 %d", left)
	}
	must(pool.QueryRow(ctx, `SELECT count(*) FROM seat_states WHERE show_id = $1 AND state = 'AVAILABLE'`, evs[0].Shows[1].ID).Scan(&left))
	if left != 541 {
		t.Fatalf("2회차 잔여 %d", left)
	}
}
