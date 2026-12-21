// seed: reservation_db 좌석 상태(docs/data-model.md "seed")
package main

import (
	"context"
	"os"
	"time"

	"seatline/kit/dbx"
	"seatline/kit/env"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/reservation/cmd/seed/seedlib"
)

func main() {
	var e env.Reader
	url := e.Required("DATABASE_URL")
	reset := e.Bool("SEED_RESET", false) // make seed-reset: 판매·선점을 지운 뒤 seed
	demo := e.Bool("SEED_DEMO", false)   // make seed-demo: seed 뒤 데모 판매 상태(공연 1 판매 좌석)
	log := logx.New("reservation-seed")
	e.MustValid(log)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	pool, err := dbx.Open(ctx, url, 2)
	if err != nil {
		log.Error("db", "err", err.Error())
		os.Exit(1)
	}
	defer pool.Close()
	if reset {
		released, err := seedlib.Reset(ctx, pool, kst.Now())
		if err != nil {
			log.Error("reset 실패", "err", err.Error())
			os.Exit(1)
		}
		log.Info("reset 완료", "released", released)
	}
	n, err := seedlib.Seed(ctx, pool, kst.Now())
	if err != nil {
		log.Error("seed 실패", "err", err.Error())
		os.Exit(1)
	}
	log.Info("seed 완료", "sold_marked", n)
	if demo {
		m, err := seedlib.Demo(ctx, pool, kst.Now())
		if err != nil {
			log.Error("demo 실패", "err", err.Error())
			os.Exit(1)
		}
		log.Info("demo 완료", "sold", m)
	}
}
