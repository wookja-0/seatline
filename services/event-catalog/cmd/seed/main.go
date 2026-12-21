// seed: 공연 8개·회차·좌석(회차당 1,000석)을 catalog_db에 upsert (docs/data-model.md "seed"). 여러 번 실행해도 같다.
package main

import (
	"context"
	"os"
	"time"

	"seatline/event-catalog/cmd/seed/seedlib"
	"seatline/kit/dbx"
	"seatline/kit/env"
	"seatline/kit/kst"
	"seatline/kit/logx"
)

func main() {
	var e env.Reader
	url := e.Required("DATABASE_URL")
	log := logx.New("event-catalog-seed")
	e.MustValid(log)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	pool, err := dbx.Open(ctx, url, 2)
	if err != nil {
		log.Error("db", "err", err.Error())
		os.Exit(1)
	}
	defer pool.Close()
	if err := seedlib.Seed(ctx, pool, kst.Now()); err != nil {
		log.Error("seed 실패", "err", err.Error())
		os.Exit(1)
	}
	log.Info("seed 완료: 공연 8개")
}
