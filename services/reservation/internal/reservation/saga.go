package reservation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kafkax"
	"seatline/kit/kst"
	"seatline/reservation/internal/outbox"
	"seatline/reservation/internal/store"
)

var ErrNotCancellable = httpx.E(409, "NOT_CANCELLABLE", "지금은 취소할 수 없어요.")

type ConfirmedData struct {
	ReservationID string    `json:"reservationId"`
	Code          string    `json:"code"`
	UserID        string    `json:"userId"`
	ShowID        string    `json:"showId"`
	EventID       string    `json:"eventId"`
	EventTitle    string    `json:"eventTitle"`
	Venue         string    `json:"venue"`
	StartsAt      string    `json:"startsAt"`
	Seats         []SeatRef `json:"seats"`
	Amount        int       `json:"amount"`
	PaymentID     string    `json:"paymentId"`
	ConfirmedAt   string    `json:"confirmedAt"`
}

type CancelledData struct {
	ReservationID string    `json:"reservationId"`
	Code          string    `json:"code"`
	UserID        string    `json:"userId"`
	ShowID        string    `json:"showId"`
	EventID       string    `json:"eventId"`
	EventTitle    string    `json:"eventTitle"`
	Venue         string    `json:"venue"`
	StartsAt      string    `json:"startsAt"`
	Seats         []SeatRef `json:"seats"`
	Amount        int       `json:"amount"`
	Reason        string    `json:"reason"`
	CancelledAt   string    `json:"cancelledAt"`
}

type RefundRequestedData struct {
	ReservationID string `json:"reservationId"`
	PaymentID     string `json:"paymentId"`
	Amount        int    `json:"amount"`
	Reason        string `json:"reason"`
}

type paymentEvent struct {
	PaymentID       string `json:"paymentId"`
	ReservationID   string `json:"reservationId"`
	Reason          string `json:"reason"`
	CountsAsFailure bool   `json:"countsAsFailure"`
	ApprovedAt      string `json:"approvedAt"`
}

type expireEvent struct {
	ReservationID string `json:"reservationId"`
}

// HandleEvent: payment.completed, payment.failed, reservation.expire-requested (컨슈머 그룹 reservation-saga).
// 같은 트랜잭션에서 inbox(processed_events) 기록 → 같은 이벤트는 한 번만 처리.
func (s *Service) HandleEvent(ctx context.Context, r *kgo.Record) (kafkax.Result, error) {
	var env kafkax.Envelope
	if err := json.Unmarshal(r.Value, &env); err != nil || !ids.Valid(env.ID) {
		s.Log.WarnContext(ctx, "잘못된 이벤트", "topic", r.Topic, "offset", r.Offset)
		return kafkax.Duplicate, nil
	}
	result := kafkax.OK
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		q := store.New(tx)
		n, err := q.InsertProcessedEvent(ctx, env.ID)
		if err != nil {
			return err
		}
		if n == 0 {
			result = kafkax.Duplicate
			return nil
		}
		switch env.Type {
		case "payment.completed":
			var d paymentEvent
			if err := json.Unmarshal(env.Data, &d); err != nil {
				return nil
			}
			return s.onCompleted(ctx, q, d)
		case "payment.failed":
			var d paymentEvent
			if err := json.Unmarshal(env.Data, &d); err != nil {
				return nil
			}
			return s.onFailed(ctx, q, d)
		case "reservation.expire-requested":
			var d expireEvent
			if err := json.Unmarshal(env.Data, &d); err != nil {
				return nil
			}
			return s.onExpire(ctx, q, d.ReservationID)
		}
		return nil
	})
	if err != nil {
		return kafkax.Failed, err
	}
	return result, nil
}

func (s *Service) lock(ctx context.Context, q *store.Queries, id string) (store.Reservation, bool, error) {
	if !ids.Valid(id) {
		return store.Reservation{}, false, nil
	}
	r, err := q.GetReservationForUpdate(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return r, false, nil
	}
	return r, err == nil, err
}

func (s *Service) onCompleted(ctx context.Context, q *store.Queries, d paymentEvent) error {
	r, ok, err := s.lock(ctx, q, d.ReservationID)
	if err != nil || !ok {
		return err
	}
	switch r.Status {
	case "HELD":
		now := s.Now().In(kst.Loc)
		pid := d.PaymentID
		if err := s.confirmTx(ctx, q, r.ID, &pid, now); err != nil {
			return err
		}
		seats, err := s.seatRefs(ctx, q, r.ID)
		if err != nil {
			return err
		}
		show, err := s.Catalog.Show(ctx, r.ShowID)
		if err != nil {
			return err
		}
		if _, err := outbox.Add(ctx, q, "reservation.confirmed", r.ID, Source, ConfirmedData{ReservationID: r.ID, Code: r.Code, UserID: r.UserID,
			ShowID: r.ShowID, EventID: r.EventID, EventTitle: show.EventTitle, Venue: show.Venue, StartsAt: show.StartsAt, Seats: seats, Amount: int(r.Amount), PaymentID: pid, ConfirmedAt: kst.Format(now)}); err != nil {
			return err
		}
		s.M.Confirmed.Inc()
		s.M.ConfirmedSeats.Add(float64(len(seats)))
		s.M.ConfirmedAmount.Add(float64(r.Amount))
		s.Log.InfoContext(ctx, "reservation confirmed", "reservation_id", r.ID, "payment_id", pid)
	case "CANCELLED":
		// R1: 승인과 만료가 겹쳤다. 이미 취소된 예약의 승인 → 환불 요청
		_, err := outbox.Add(ctx, q, "payment.refund-requested", r.ID, Source,
			RefundRequestedData{ReservationID: r.ID, PaymentID: d.PaymentID, Amount: int(r.Amount), Reason: "REFUNDED"})
		s.Log.WarnContext(ctx, "취소된 예약의 결제 완료: 환불 요청", "reservation_id", r.ID, "payment_id", d.PaymentID)
		return err
	}
	return nil // CONFIRMED: 이미 처리됨
}

func (s *Service) onFailed(ctx context.Context, q *store.Queries, d paymentEvent) error {
	r, ok, err := s.lock(ctx, q, d.ReservationID)
	if err != nil || !ok || r.Status != "HELD" {
		return err
	}
	n, err := q.RecordPaymentFailure(ctx, store.RecordPaymentFailureParams{Counts: d.CountsAsFailure, Reason: &d.Reason, ID: r.ID})
	if err != nil {
		return err
	}
	if int(n) >= s.Cfg.MaxPaymentFailures {
		return s.cancelTx(ctx, q, r, "PAYMENT_FAILED")
	}
	return nil
}

func (s *Service) onExpire(ctx context.Context, q *store.Queries, id string) error {
	r, ok, err := s.lock(ctx, q, id)
	if err != nil || !ok || r.Status != "HELD" {
		return err // 이미 다른 상태면 무시(RV10)
	}
	if r.HoldExpiresAt.After(s.Now()) {
		return nil // 아직 만료 전(시계 차이 등)
	}
	return s.cancelTx(ctx, q, r, "EXPIRED")
}

func (s *Service) seatRefs(ctx context.Context, q *store.Queries, id string) ([]SeatRef, error) {
	rows, err := q.ListReservationSeats(ctx, []string{id})
	if err != nil {
		return nil, err
	}
	out := make([]SeatRef, len(rows))
	for i, st := range rows {
		out[i] = SeatRef{SeatID: st.SeatID, Zone: st.Zone, Row: st.Row, No: int(st.No), Grade: st.Grade, Price: int(st.Price)}
	}
	return out, nil
}

// cancelTx: 좌석 AVAILABLE(+event.seats), 예약 CANCELLED(reason), reservation.cancelled 발행. REFUNDED면 환불 요청도 같은 트랜잭션.
func (s *Service) cancelTx(ctx context.Context, q *store.Queries, r store.Reservation, reason string) error {
	now := s.Now().In(kst.Loc)
	seats, err := s.seatRefs(ctx, q, r.ID)
	if err != nil {
		return err
	}
	for _, st := range seats {
		ss, err := q.SetSeatState(ctx, store.SetSeatStateParams{State: "AVAILABLE", ReservationID: nil, SeatID: st.SeatID})
		if err != nil {
			return err
		}
		if _, err := outbox.Add(ctx, q, "event.seats", st.SeatID, Source, SeatsData{ShowID: r.ShowID, SeatID: st.SeatID, Zone: st.Zone,
			Grade: st.Grade, State: "AVAILABLE", Version: int(ss.Version)}); err != nil {
			return err
		}
	}
	if err := q.CancelReservation(ctx, store.CancelReservationParams{Reason: &reason, CancelledAt: &now, ID: r.ID}); err != nil {
		return err
	}
	show, err := s.Catalog.Show(ctx, r.ShowID)
	if err != nil {
		return err
	}
	if _, err := outbox.Add(ctx, q, "reservation.cancelled", r.ID, Source, CancelledData{ReservationID: r.ID, Code: r.Code, UserID: r.UserID,
		ShowID: r.ShowID, EventID: r.EventID, EventTitle: show.EventTitle, Venue: show.Venue, StartsAt: show.StartsAt, Seats: seats, Amount: int(r.Amount), Reason: reason, CancelledAt: kst.Format(now)}); err != nil {
		return err
	}
	if reason == "REFUNDED" {
		if r.PaymentID == nil {
			return fmt.Errorf("확정 예약 %s 에 payment_id 없음", r.ID)
		}
		if _, err := outbox.Add(ctx, q, "payment.refund-requested", r.ID, Source,
			RefundRequestedData{ReservationID: r.ID, PaymentID: *r.PaymentID, Amount: int(r.Amount), Reason: "REFUNDED"}); err != nil {
			return err
		}
	}
	s.M.Cancelled.WithLabelValues(reason).Inc()
	if reason == "REFUNDED" {
		s.M.RefundedSeats.Add(float64(len(seats)))
		s.M.RefundedAmount.Add(float64(r.Amount))
	}
	s.Log.InfoContext(ctx, "reservation cancelled", "reservation_id", r.ID, "reason", reason)
	return nil
}

// PaymentChecker: 진행 중(CONFIRMING) 결제가 있는지. payment API를 사용자 토큰으로 조회한다.
type PaymentChecker interface {
	Confirming(ctx context.Context, reservationID, bearer string) (bool, error)
}

// Cancel: DELETE /api/reservations/{id}. HELD → USER_CANCELED, CONFIRMED → REFUNDED(+환불 요청).
func (s *Service) Cancel(ctx context.Context, userID, id, bearer string) (View, error) {
	if !ids.Valid(id) {
		return View{}, httpx.ErrNotFound
	}
	q0 := store.New(s.Pool)
	r0, err := q0.GetReservation(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return View{}, httpx.ErrNotFound
	} else if err != nil {
		return View{}, err
	}
	if r0.UserID != userID {
		return View{}, httpx.ErrForbidden
	}
	if r0.Status == "HELD" && s.Payments != nil {
		busy, err := s.Payments.Confirming(ctx, id, bearer)
		if err != nil {
			return View{}, err
		}
		if busy {
			return View{}, ErrNotCancellable.With("reason", "PAYMENT_CONFIRMING")
		}
	}
	show, err := s.Catalog.Show(ctx, r0.ShowID)
	if err != nil {
		return View{}, err
	}
	if starts, err := time.Parse(kst.Layout, show.StartsAt); err == nil && !s.Now().Before(starts) {
		return View{}, ErrNotCancellable.With("reason", "SHOW_STARTED")
	}
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		q := store.New(tx)
		r, err := q.GetReservationForUpdate(ctx, id)
		if err != nil {
			return err
		}
		switch r.Status {
		case "HELD":
			return s.cancelTx(ctx, q, r, "USER_CANCELED")
		case "CONFIRMED":
			return s.cancelTx(ctx, q, r, "REFUNDED")
		default:
			return ErrNotCancellable.With("reason", "ALREADY_CANCELLED")
		}
	})
	if err != nil {
		return View{}, err
	}
	return s.Get(ctx, userID, id)
}
