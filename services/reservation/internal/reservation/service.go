// Package reservation: 좌석 선점(낙관적 락), 예약 조회·취소, 예매 Saga(docs/domain-flows.md).
package reservation

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"

	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kst"
	"seatline/reservation/internal/catalogclient"
	"seatline/reservation/internal/outbox"
	"seatline/reservation/internal/store"
)

const Source = "reservation"

var (
	ErrSeatNotAvailable = httpx.E(409, "SEAT_NOT_AVAILABLE", "이미 선택된 좌석이 있어요.")
	ErrActiveHold       = httpx.E(409, "ACTIVE_HOLD_EXISTS", "이미 선점한 좌석이 있어요.")
	ErrTooManySeats     = httpx.E(400, "TOO_MANY_SEATS", "좌석은 한 번에 최대 4석까지 고를 수 있어요.")
)

type Config struct {
	HoldTTL            time.Duration
	MaxSeats           int
	MaxPaymentFailures int
	AdmissionRequired  bool
}

type Metrics struct {
	Holds     *prometheus.CounterVec
	Confirmed prometheus.Counter
	Cancelled *prometheus.CounterVec
	// 판매 좌석·금액(대시보드 seatline-business): 확정 − 환불
	ConfirmedSeats, ConfirmedAmount, RefundedSeats, RefundedAmount prometheus.Counter
}

func NewMetrics(reg prometheus.Registerer) *Metrics {
	m := &Metrics{
		Holds:     prometheus.NewCounterVec(prometheus.CounterOpts{Name: "reservation_holds_total", Help: "선점 요청 결과"}, []string{"result"}),
		Confirmed: prometheus.NewCounter(prometheus.CounterOpts{Name: "reservation_confirmed_total", Help: "확정 수"}),
		Cancelled: prometheus.NewCounterVec(prometheus.CounterOpts{Name: "reservation_cancelled_total", Help: "취소 수"}, []string{"reason"}),
	}
	c := func(name, help string) prometheus.Counter {
		return prometheus.NewCounter(prometheus.CounterOpts{Name: name, Help: help})
	}
	m.ConfirmedSeats, m.ConfirmedAmount = c("reservation_confirmed_seats_total", "확정 좌석 수"), c("reservation_confirmed_amount_total", "확정 금액(원)")
	m.RefundedSeats, m.RefundedAmount = c("reservation_refunded_seats_total", "환불 좌석 수"), c("reservation_refunded_amount_total", "환불 금액(원)")
	reg.MustRegister(m.Holds, m.Confirmed, m.Cancelled, m.ConfirmedSeats, m.ConfirmedAmount, m.RefundedSeats, m.RefundedAmount)
	for _, r := range []string{"ok", "seat_conflict", "active_hold", "admission_invalid", "too_many"} {
		m.Holds.WithLabelValues(r)
	}
	for _, r := range []string{"EXPIRED", "PAYMENT_FAILED", "USER_CANCELED", "REFUNDED"} {
		m.Cancelled.WithLabelValues(r)
	}
	return m
}

type Service struct {
	Pool      *pgxpool.Pool
	Catalog   *catalogclient.Client
	Cfg       Config
	Log       *slog.Logger
	M         *Metrics
	Now       func() time.Time
	Payments  PaymentChecker
	Admission AdmissionChecker
}

// AdmissionChecker: 입장 토큰 검증(queue). ADMISSION_REQUIRED=false 면 쓰지 않는다.
type AdmissionChecker interface {
	Check(ctx context.Context, token, userID, showID string) error
}

// Code: 사람이 읽는 예매번호 "R-" + UUIDv7 뒤 8자리 대문자(앞 8자리는 시각이라 겹친다)
func Code(id string) string { return "R-" + strings.ToUpper(id[len(id)-8:]) }

func (s *Service) Hold(ctx context.Context, userID, showID string, seatIDs []string, admissionToken string) (View, error) {
	if !ids.Valid(showID) {
		return View{}, httpx.ErrValidation.With("fields", map[string]string{"showId": "회차 ID 형식이 아니에요."})
	}
	if s.Cfg.AdmissionRequired && s.Admission != nil {
		if err := s.Admission.Check(ctx, admissionToken, userID, showID); err != nil {
			if isCode(err, "ADMISSION_EXPIRED") {
				s.M.Holds.WithLabelValues("admission_invalid").Inc()
			}
			return View{}, err
		}
	}
	if len(seatIDs) == 0 {
		return View{}, httpx.ErrValidation.With("fields", map[string]string{"seatIds": "좌석을 골라 주세요."})
	}
	if len(seatIDs) > s.Cfg.MaxSeats {
		s.M.Holds.WithLabelValues("too_many").Inc()
		return View{}, ErrTooManySeats.With("max", s.Cfg.MaxSeats)
	}
	seatIDs = slices.Clone(seatIDs)
	slices.Sort(seatIDs) // 잠금 순서 고정(교착 방지)
	if len(slices.Compact(slices.Clone(seatIDs))) != len(seatIDs) {
		return View{}, httpx.ErrValidation.With("fields", map[string]string{"seatIds": "같은 좌석이 두 번 들어 있어요."})
	}
	for _, id := range seatIDs {
		if !ids.Valid(id) {
			return View{}, httpx.ErrValidation.With("fields", map[string]string{"seatIds": "좌석 ID 형식이 아니에요."})
		}
	}
	q := store.New(s.Pool)
	if id, err := q.FindActiveHold(ctx, store.FindActiveHoldParams{UserID: userID, ShowID: showID}); err == nil {
		s.M.Holds.WithLabelValues("active_hold").Inc()
		return View{}, ErrActiveHold.With("reservationId", id)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return View{}, err
	}
	show, err := s.Catalog.Show(ctx, showID)
	if errors.Is(err, catalogclient.ErrNotFound) {
		return View{}, httpx.ErrNotFound
	} else if err != nil {
		return View{}, err
	}
	seats, err := s.Catalog.Seats(ctx, showID, seatIDs)
	if errors.Is(err, catalogclient.ErrNotFound) {
		s.M.Holds.WithLabelValues("seat_conflict").Inc()
		return View{}, ErrSeatNotAvailable.With("seatIds", seatIDs)
	} else if err != nil {
		return View{}, err
	}

	now := s.Now().In(kst.Loc)
	resID := ids.New()
	refs := make([]SeatRef, len(seats))
	amount := 0
	for i, st := range seats {
		refs[i] = SeatRef{SeatID: st.SeatID, Zone: st.Zone, Row: st.Row, No: st.No, Grade: st.Grade, Price: st.Price}
		amount += st.Price
	}
	expires := now.Add(s.Cfg.HoldTTL)

	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		q := store.New(tx)
		states, err := q.GetSeatStates(ctx, seatIDs)
		if err != nil {
			return err
		}
		byID := map[string]store.SeatState{}
		for _, st := range states {
			byID[st.SeatID] = st
		}
		var taken []string
		for _, id := range seatIDs {
			if st, ok := byID[id]; !ok || st.State != "AVAILABLE" || st.ShowID != showID {
				taken = append(taken, id)
			}
		}
		if len(taken) > 0 {
			return ErrSeatNotAvailable.With("seatIds", taken)
		}
		for _, id := range seatIDs {
			n, err := q.HoldSeat(ctx, store.HoldSeatParams{ReservationID: &resID, SeatID: id, Version: byID[id].Version})
			if err != nil {
				return err
			}
			if n == 0 { // 다른 요청이 먼저 바꿈(낙관적 락)
				return ErrSeatNotAvailable.With("seatIds", []string{id})
			}
		}
		if err := q.InsertReservation(ctx, store.InsertReservationParams{ID: resID, Code: Code(resID), UserID: userID, ShowID: showID,
			EventID: show.EventID, Amount: int32(amount), HoldExpiresAt: expires, HeldAt: now}); err != nil {
			return err
		}
		for _, r := range refs {
			if err := q.InsertReservationSeat(ctx, store.InsertReservationSeatParams{ReservationID: resID, SeatID: r.SeatID, Zone: r.Zone,
				Row: r.Row, No: int32(r.No), Grade: r.Grade, Price: int32(r.Price)}); err != nil {
				return err
			}
			if _, err := outbox.Add(ctx, q, "event.seats", r.SeatID, Source, SeatsData{ShowID: showID, SeatID: r.SeatID, Zone: r.Zone,
				Grade: r.Grade, State: "HELD", Version: int(byID[r.SeatID].Version) + 1}); err != nil {
				return err
			}
		}
		_, err = outbox.Add(ctx, q, "reservation.held", resID, Source, HeldData{ReservationID: resID, Code: Code(resID), UserID: userID,
			ShowID: showID, EventID: show.EventID, EventTitle: show.EventTitle, Seats: refs, Amount: amount, HoldExpiresAt: kst.Format(expires)})
		return err
	})
	var pgErr *pgconn.PgError
	switch {
	case errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "reservations_active_hold_uq":
		s.M.Holds.WithLabelValues("active_hold").Inc()
		if id, e := store.New(s.Pool).FindActiveHold(ctx, store.FindActiveHoldParams{UserID: userID, ShowID: showID}); e == nil {
			return View{}, ErrActiveHold.With("reservationId", id)
		}
		return View{}, ErrActiveHold
	case errors.Is(err, ErrSeatNotAvailable) || isCode(err, "SEAT_NOT_AVAILABLE"):
		s.M.Holds.WithLabelValues("seat_conflict").Inc()
		return View{}, err
	case err != nil:
		return View{}, err
	}
	s.M.Holds.WithLabelValues("ok").Inc()
	return s.Get(ctx, userID, resID)
}

// confirmTx: 좌석 SOLD + 예약 CONFIRMED (+ event.seats). payment.completed 처리에서 쓴다.
func (s *Service) confirmTx(ctx context.Context, q *store.Queries, resID string, paymentID *string, now time.Time) error {
	r, err := q.GetReservationForUpdate(ctx, resID)
	if err != nil {
		return err
	}
	seats, err := q.ListReservationSeats(ctx, []string{resID})
	if err != nil {
		return err
	}
	for _, st := range seats {
		ss, err := q.SetSeatState(ctx, store.SetSeatStateParams{State: "SOLD", ReservationID: &resID, SeatID: st.SeatID})
		if err != nil {
			return err
		}
		if _, err := outbox.Add(ctx, q, "event.seats", st.SeatID, Source, SeatsData{ShowID: r.ShowID, SeatID: st.SeatID, Zone: st.Zone,
			Grade: st.Grade, State: "SOLD", Version: int(ss.Version)}); err != nil {
			return err
		}
	}
	return q.ConfirmReservation(ctx, store.ConfirmReservationParams{ID: resID, ConfirmedAt: &now, PaymentID: paymentID})
}

func isCode(err error, code string) bool {
	var e *httpx.Error
	return errors.As(err, &e) && e.Code == code
}

func (s *Service) Get(ctx context.Context, userID, id string) (View, error) {
	if !ids.Valid(id) {
		return View{}, httpx.ErrNotFound
	}
	q := store.New(s.Pool)
	r, err := q.GetReservation(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return View{}, httpx.ErrNotFound
	} else if err != nil {
		return View{}, err
	}
	if r.UserID != userID {
		return View{}, httpx.ErrForbidden
	}
	vs, err := s.views(ctx, q, []store.Reservation{r})
	if err != nil {
		return View{}, err
	}
	return vs[0], nil
}

func (s *Service) List(ctx context.Context, userID, status string) ([]View, error) {
	var st *string
	switch status {
	case "":
	case "HELD", "CONFIRMED", "CANCELLED":
		st = &status
	default:
		return nil, httpx.ErrValidation.With("fields", map[string]string{"status": "HELD, CONFIRMED, CANCELLED 중 하나"})
	}
	q := store.New(s.Pool)
	rs, err := q.ListReservationsByUser(ctx, store.ListReservationsByUserParams{UserID: userID, Status: st})
	if err != nil {
		return nil, err
	}
	return s.views(ctx, q, rs)
}

func (s *Service) views(ctx context.Context, q *store.Queries, rs []store.Reservation) ([]View, error) {
	out := make([]View, 0, len(rs))
	if len(rs) == 0 {
		return out, nil
	}
	idList := make([]string, len(rs))
	for i, r := range rs {
		idList[i] = r.ID
	}
	seats, err := q.ListReservationSeats(ctx, idList)
	if err != nil {
		return nil, err
	}
	bySeat := map[string][]SeatRef{}
	for _, st := range seats {
		bySeat[st.ReservationID] = append(bySeat[st.ReservationID], SeatRef{SeatID: st.SeatID, Zone: st.Zone, Row: st.Row, No: int(st.No), Grade: st.Grade, Price: int(st.Price)})
	}
	for _, r := range rs {
		show, err := s.Catalog.Show(ctx, r.ShowID)
		if err != nil {
			return nil, err
		}
		v := View{ID: r.ID, Code: r.Code, ShowID: r.ShowID, EventID: r.EventID, EventTitle: show.EventTitle, Venue: show.Venue, StartsAt: show.StartsAt,
			Seats: bySeat[r.ID], Amount: int(r.Amount), Status: r.Status, Reason: r.Reason, HoldExpiresAt: kst.Format(r.HoldExpiresAt),
			PaymentFailures: int(r.PaymentFailures), LastPaymentFailure: r.LastPaymentFailure, HeldAt: kst.Format(r.HeldAt),
			ConfirmedAt: kst.Ptr(r.ConfirmedAt), CancelledAt: kst.Ptr(r.CancelledAt)}
		if v.Seats == nil {
			v.Seats = []SeatRef{}
		}
		out = append(out, v)
	}
	return out, nil
}
