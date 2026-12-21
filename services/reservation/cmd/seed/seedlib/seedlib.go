// Package seedlib: reservation seed — 모든 좌석의 seat_states(AVAILABLE)와 매진 공연 좌석 SOLD(+event.seats outbox).
// 여러 번 실행해도 같다: 이미 있는 좌석 상태는 건드리지 않는다.
package seedlib

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"seatline/kit/seeddata"
	"seatline/reservation/internal/outbox"
	"seatline/reservation/internal/reservation"
	"seatline/reservation/internal/store"
)

type beginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

func Seed(ctx context.Context, db beginner, now time.Time) (soldMarked int, err error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := store.New(tx)
	for _, ev := range seeddata.Events(now) {
		for _, sh := range ev.Shows {
			seats := seeddata.Seats(sh.ID)
			rows := make([][]any, 0, len(seats))
			for _, s := range seats {
				rows = append(rows, []any{s.ID, s.ShowID, s.Zone, s.Grade})
			}
			// 임시 테이블로 COPY 후 없는 것만 넣는다
			if _, err := tx.Exec(ctx, `CREATE TEMP TABLE IF NOT EXISTS seed_seats (seat_id uuid, show_id uuid, zone text, grade text) ON COMMIT DROP`); err != nil {
				return 0, err
			}
			if _, err := tx.Exec(ctx, `TRUNCATE seed_seats`); err != nil {
				return 0, err
			}
			if _, err := tx.CopyFrom(ctx, pgx.Identifier{"seed_seats"}, []string{"seat_id", "show_id", "zone", "grade"}, pgx.CopyFromRows(rows)); err != nil {
				return 0, err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO seat_states (seat_id, show_id, zone, grade) SELECT seat_id, show_id, zone, grade FROM seed_seats ON CONFLICT (seat_id) DO NOTHING`); err != nil {
				return 0, err
			}
			if !ev.SoldOut {
				continue
			}
			sold, err := tx.Query(ctx, `UPDATE seat_states SET state = 'SOLD', version = version + 1
				WHERE show_id = $1 AND state = 'AVAILABLE' AND reservation_id IS NULL RETURNING seat_id, zone, grade, version`, sh.ID)
			if err != nil {
				return 0, err
			}
			type row struct {
				id, zone, grade string
				ver             int
			}
			var marked []row
			for sold.Next() {
				var r row
				if err := sold.Scan(&r.id, &r.zone, &r.grade, &r.ver); err != nil {
					return 0, err
				}
				marked = append(marked, r)
			}
			sold.Close()
			for _, r := range marked {
				if _, err := outbox.Add(ctx, q, "event.seats", r.id, reservation.Source,
					reservation.SeatsData{ShowID: sh.ID, SeatID: r.id, Zone: r.zone, Grade: r.grade, State: "SOLD", Version: r.ver}); err != nil {
					return 0, err
				}
			}
			soldMarked += len(marked)
		}
	}
	return soldMarked, tx.Commit(ctx)
}

// Reset: 판매·선점 상태를 seed 직후로 되돌린다(make seed-reset). 예약을 모두 지우고, 매진 공연이 아닌 회차에서
// AVAILABLE이 아닌 좌석을 AVAILABLE로 바꾼다(version+1, event.seats outbox). catalog 캐시는 이 이벤트로 따라온다.
// 매진 공연 좌석(seed가 SOLD로 둔 것)은 그대로다.
func Reset(ctx context.Context, db beginner, now time.Time) (released int, err error) {
	var soldOut []string
	for _, ev := range seeddata.Events(now) {
		if ev.SoldOut {
			for _, sh := range ev.Shows {
				soldOut = append(soldOut, sh.ID)
			}
		}
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	rows, err := tx.Query(ctx, `UPDATE seat_states SET state = 'AVAILABLE', reservation_id = NULL, version = version + 1
		WHERE state <> 'AVAILABLE' AND NOT (show_id::text = ANY($1)) RETURNING seat_id, show_id, zone, grade, version`, soldOut)
	if err != nil {
		return 0, err
	}
	var data []reservation.SeatsData
	for rows.Next() {
		var d reservation.SeatsData
		if err := rows.Scan(&d.SeatID, &d.ShowID, &d.Zone, &d.Grade, &d.Version); err != nil {
			return 0, err
		}
		d.State = "AVAILABLE"
		data = append(data, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE seat_states SET reservation_id = NULL WHERE reservation_id IS NOT NULL`); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM reservation_seats`); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM reservations`); err != nil {
		return 0, err
	}
	q := store.New(tx)
	for _, d := range data {
		if _, err := outbox.Add(ctx, q, "event.seats", d.SeatID, reservation.Source, d); err != nil {
			return 0, err
		}
	}
	return len(data), tx.Commit(ctx)
}

// DemoSold: 데모 판매 상태(make seed-demo, docs/data-model.md). 공연 1의 회차별·등급별 판매 좌석 수.
// 1회차 잔여 312(VIP 18 · R 104 · S 190), 2회차 잔여 541(VIP 46 · R 87 · S 408).
var DemoSold = []map[string]int{
	{"VIP": 108, "R": 64, "S": 516},
	{"VIP": 80, "R": 81, "S": 298},
}

// Demo: 공연 1 회차별로 등급마다 DemoSold만큼 AVAILABLE 좌석을 SOLD로(좌석은 md5 순서로 흩어지게, 실행마다 같음).
// 예약 행 없이 좌석 상태만 바꾸고 event.seats를 낸다(확정 메일이 나가지 않게). Reset 뒤에 부른다.
func Demo(ctx context.Context, db beginner, now time.Time) (marked int, err error) {
	ev := seeddata.Events(now)[0]
	tx, err := db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	q := store.New(tx)
	for i, sh := range ev.Shows {
		if i >= len(DemoSold) {
			break
		}
		for _, g := range []string{"VIP", "R", "S"} {
			rows, err := tx.Query(ctx, `UPDATE seat_states SET state = 'SOLD', version = version + 1
				WHERE seat_id IN (SELECT seat_id FROM seat_states WHERE show_id = $1 AND grade = $2 AND state = 'AVAILABLE'
					ORDER BY md5(seat_id::text) LIMIT $3)
				RETURNING seat_id, show_id, zone, grade, version`, sh.ID, g, DemoSold[i][g])
			if err != nil {
				return 0, err
			}
			var data []reservation.SeatsData
			for rows.Next() {
				var d reservation.SeatsData
				if err := rows.Scan(&d.SeatID, &d.ShowID, &d.Zone, &d.Grade, &d.Version); err != nil {
					return 0, err
				}
				d.State = "SOLD"
				data = append(data, d)
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return 0, err
			}
			for _, d := range data {
				if _, err := outbox.Add(ctx, q, "event.seats", d.SeatID, reservation.Source, d); err != nil {
					return 0, err
				}
			}
			marked += len(data)
		}
	}
	return marked, tx.Commit(ctx)
}
