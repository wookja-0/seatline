// migrate up: goose 마이그레이션(마이그레이션 Job, sidecar 없음)
package main

import (
	"context"
	"os"
	"time"

	"seatline/event-catalog/db"
	"seatline/kit/dbx"
	"seatline/kit/env"
	"seatline/kit/logx"
)

func main() {
	var e env.Reader
	url := e.Required("DATABASE_URL")
	log := logx.New(e.String("SERVICE_NAME", "event-catalog"))
	e.MustValid(log)
	if len(os.Args) < 2 || os.Args[1] != "up" {
		log.Error("사용: migrate up")
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if err := dbx.Migrate(ctx, url, db.Migrations, "migrations"); err != nil {
		log.Error("migrate 실패", "err", err.Error())
		os.Exit(1)
	}
	log.Info("migrate up 완료")
}
