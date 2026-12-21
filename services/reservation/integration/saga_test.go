//go:build integration

package integration

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/ids"
	"seatline/kit/kafkax"
	"seatline/kit/kst"
	"seatline/reservation/internal/reservation"
	"seatline/reservation/internal/store"
)

type paymentsStub struct {
	mu         sync.Mutex
	confirming map[string]bool
}

func (p *paymentsStub) Confirming(_ context.Context, id, _ string) (bool, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.confirming[id], nil
}

var seatCursor = 0

// 2층 좌석을 순서대로 하나씩 쓴다(테스트끼리 겹치지 않게)
func nextSeat(t *testing.T) string {
	t.Helper()
	seatCursor++
	return seat(0, "2F", string(rune('A'+seatCursor/29)), seatCursor%29+1).ID
}

func hold(t *testing.T, user string) reservation.View {
	t.Helper()
	v, err := svc.Hold(context.Background(), user, evs[0].Shows[0].ID, []string{nextSeat(t)}, "")
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func event(t *testing.T, typ string, data any) *kgo.Record {
	t.Helper()
	env, err := kafkax.NewEnvelope(typ, "payment", data)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(env)
	return &kgo.Record{Topic: typ, Value: b}
}

func handle(t *testing.T, r *kgo.Record) kafkax.Result {
	t.Helper()
	res, err := svc.HandleEvent(context.Background(), r)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func outboxTopics(t *testing.T, key string) []string {
	t.Helper()
	rows, err := pool.Query(context.Background(), `SELECT topic FROM outbox WHERE key = $1 ORDER BY created_at, id`, key)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		_ = rows.Scan(&s)
		out = append(out, s)
	}
	return out
}

func status(t *testing.T, id string) store.Reservation {
	t.Helper()
	r, err := store.New(pool).GetReservation(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func seatState(t *testing.T, seatID string) string {
	ss, _ := store.New(pool).GetSeatStates(context.Background(), []string{seatID})
	return ss[0].State
}

func failed(resID, reason string, counts bool) map[string]any {
	return map[string]any{"paymentId": ids.New(), "reservationId": resID, "userId": ids.New(), "method": "card", "amount": 1, "reason": reason, "countsAsFailure": counts}
}

func TestRV6_PaymentFailureCount(t *testing.T) {
	v := hold(t, ids.New())
	handle(t, event(t, "payment.failed", failed(v.ID, "USER_CANCELED", false)))
	handle(t, event(t, "payment.failed", failed(v.ID, "CARD_DECLINED", true)))
	r := status(t, v.ID)
	if r.Status != "HELD" || r.PaymentFailures != 1 || *r.LastPaymentFailure != "CARD_DECLINED" {
		t.Fatalf("1회 실패 후 %+v", r)
	}
	dup := event(t, "payment.failed", failed(v.ID, "LIMIT_EXCEEDED", true))
	handle(t, dup)
	if res := handle(t, dup); res != kafkax.Duplicate {
		t.Fatal("같은 이벤트가 두 번 처리됨(inbox)")
	}
	if status(t, v.ID).PaymentFailures != 2 {
		t.Fatal("중복 이벤트가 횟수를 올림")
	}
	handle(t, event(t, "payment.failed", failed(v.ID, "CONFIRM_FAILED", true)))
	r = status(t, v.ID)
	if r.Status != "CANCELLED" || *r.Reason != "PAYMENT_FAILED" || r.PaymentFailures != 3 {
		t.Fatalf("3회째 취소 안 됨 %+v", r)
	}
	if seatState(t, v.Seats[0].SeatID) != "AVAILABLE" {
		t.Fatal("좌석이 AVAILABLE이 아님")
	}
	if got := outboxTopics(t, v.ID); got[len(got)-1] != "reservation.cancelled" {
		t.Fatalf("outbox %v", got)
	}
}

func TestRV7_CancelHeld(t *testing.T) {
	user := ids.New()
	v := hold(t, user)
	got, err := svc.Cancel(context.Background(), user, v.ID, "Bearer x")
	if err != nil || got.Status != "CANCELLED" || *got.Reason != "USER_CANCELED" {
		t.Fatalf("%v %+v", err, got)
	}
	if seatState(t, v.Seats[0].SeatID) != "AVAILABLE" {
		t.Fatal("좌석")
	}
	for _, tp := range outboxTopics(t, v.ID) {
		if tp == "payment.refund-requested" {
			t.Fatal("결제 전 취소에 환불 요청이 나감")
		}
	}
	if _, err := svc.Cancel(context.Background(), user, v.ID, ""); err == nil {
		t.Fatal("이미 취소된 예약 재취소가 성공함")
	}
}

func confirmed(t *testing.T, user string) (reservation.View, string) {
	v := hold(t, user)
	pid := ids.New()
	handle(t, event(t, "payment.completed", map[string]any{"paymentId": pid, "reservationId": v.ID, "userId": user, "method": "card", "amount": v.Amount, "approvedAt": kst.Format(kst.Now())}))
	return v, pid
}

func TestRV8_CancelConfirmedRefunds(t *testing.T) {
	user := ids.New()
	v, pid := confirmed(t, user)
	if r := status(t, v.ID); r.Status != "CONFIRMED" || *r.PaymentID != pid || seatState(t, v.Seats[0].SeatID) != "SOLD" {
		t.Fatalf("확정 안 됨 %+v", r)
	}
	got, err := svc.Cancel(context.Background(), user, v.ID, "Bearer x")
	if err != nil || *got.Reason != "REFUNDED" {
		t.Fatalf("%v %+v", err, got)
	}
	if seatState(t, v.Seats[0].SeatID) != "AVAILABLE" {
		t.Fatal("좌석")
	}
	// reservation.cancelled 와 payment.refund-requested 가 같은 트랜잭션(같은 created_at)
	var n int
	_ = pool.QueryRow(context.Background(), `SELECT count(DISTINCT created_at) FROM outbox WHERE key = $1 AND topic IN ('reservation.cancelled','payment.refund-requested')`, v.ID).Scan(&n)
	topics := outboxTopics(t, v.ID)
	if n != 1 || topics[len(topics)-1] != "payment.refund-requested" {
		t.Fatalf("outbox %v (트랜잭션 수 %d)", topics, n)
	}
}

func TestRV9_CancelWhileConfirming(t *testing.T) {
	user := ids.New()
	v := hold(t, user)
	fakePayments.mu.Lock()
	fakePayments.confirming[v.ID] = true
	fakePayments.mu.Unlock()
	_, err := svc.Cancel(context.Background(), user, v.ID, "Bearer x")
	if err == nil || !isCode(err, "NOT_CANCELLABLE") {
		t.Fatalf("CONFIRMING 중 취소: %v", err)
	}
	if status(t, v.ID).Status != "HELD" {
		t.Fatal("상태가 바뀜")
	}
}

func TestRV10_ExpireRequested(t *testing.T) {
	user := ids.New()
	v := hold(t, user)
	expire := func() kafkax.Result {
		return handle(t, event(t, "reservation.expire-requested", map[string]any{"reservationId": v.ID, "holdExpiresAt": v.HoldExpiresAt}))
	}
	expire() // 아직 만료 전 → 무시
	if status(t, v.ID).Status != "HELD" {
		t.Fatal("만료 전인데 취소됨")
	}
	_, _ = pool.Exec(context.Background(), `UPDATE reservations SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, v.ID)
	expire()
	if r := status(t, v.ID); r.Status != "CANCELLED" || *r.Reason != "EXPIRED" {
		t.Fatalf("만료 처리 안 됨 %+v", r)
	}
	// 이미 다른 상태면 무시
	c, _ := confirmed(t, ids.New())
	_, _ = pool.Exec(context.Background(), `UPDATE reservations SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, c.ID)
	handle(t, event(t, "reservation.expire-requested", map[string]any{"reservationId": c.ID, "holdExpiresAt": c.HoldExpiresAt}))
	if status(t, c.ID).Status != "CONFIRMED" {
		t.Fatal("확정 예약이 만료됨")
	}
}

func TestR1_CompletedAfterExpiry(t *testing.T) {
	v := hold(t, ids.New())
	_, _ = pool.Exec(context.Background(), `UPDATE reservations SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, v.ID)
	handle(t, event(t, "reservation.expire-requested", map[string]any{"reservationId": v.ID, "holdExpiresAt": v.HoldExpiresAt}))
	pid := ids.New()
	handle(t, event(t, "payment.completed", map[string]any{"paymentId": pid, "reservationId": v.ID, "userId": ids.New(), "method": "card", "amount": v.Amount, "approvedAt": kst.Format(kst.Now())}))
	if r := status(t, v.ID); r.Status != "CANCELLED" || *r.Reason != "EXPIRED" {
		t.Fatalf("취소된 예약이 확정됨 %+v", r)
	}
	var payload []byte
	if err := pool.QueryRow(context.Background(), `SELECT payload FROM outbox WHERE key = $1 AND topic = 'payment.refund-requested'`, v.ID).Scan(&payload); err != nil {
		t.Fatalf("환불 요청 없음: %v", err)
	}
	var env kafkax.Envelope
	_ = json.Unmarshal(payload, &env)
	var d reservation.RefundRequestedData
	_ = json.Unmarshal(env.Data, &d)
	if d.PaymentID != pid || d.Amount != v.Amount {
		t.Fatalf("%+v", d)
	}
}

func isCode(err error, code string) bool {
	return err != nil && len(err.Error()) >= len(code) && err.Error()[:len(code)] == code
}

// X2: 같은 예약에 만료 요청이 여러 번 와도 reservation은 한 번만 처리
func TestX2_DuplicateExpireRequests(t *testing.T) {
	v := hold(t, ids.New())
	_, _ = pool.Exec(context.Background(), `UPDATE reservations SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, v.ID)
	for i := 0; i < 3; i++ { // 서로 다른 이벤트 id 3개
		handle(t, event(t, "reservation.expire-requested", map[string]any{"reservationId": v.ID, "holdExpiresAt": v.HoldExpiresAt}))
	}
	var n int
	_ = pool.QueryRow(context.Background(), `SELECT count(*) FROM outbox WHERE key = $1 AND topic = 'reservation.cancelled'`, v.ID).Scan(&n)
	if n != 1 || status(t, v.ID).Reason == nil || *status(t, v.ID).Reason != "EXPIRED" {
		t.Fatalf("취소 이벤트 %d건(1건이어야 함)", n)
	}
}
