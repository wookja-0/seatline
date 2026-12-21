// seed: 회차별 대기열 오픈 시각(queue:open:{showId}) = 공연 openAt (docs/data-model.md "queue")
package main

import (
	"context"
	"os"
	"time"

	"github.com/redis/go-redis/v9"

	"seatline/kit/env"
	"seatline/kit/kst"
	"seatline/kit/logx"
	"seatline/kit/seeddata"
	"seatline/queue/internal/queue"
)

func main() {
	var e env.Reader
	url := e.Required("REDIS_URL")
	log := logx.New("queue-seed")
	e.MustValid(log)
	opt, err := redis.ParseURL(url)
	if err != nil {
		log.Error("redis url", "err", err.Error())
		os.Exit(1)
	}
	rdb := redis.NewClient(opt)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	n := 0
	for _, ev := range seeddata.Events(kst.Now()) {
		for _, sh := range ev.Shows {
			if err := rdb.Set(ctx, queue.OpenKey(sh.ID), ev.OpenAt.UnixMilli(), 0).Err(); err != nil {
				log.Error("seed 실패", "err", err.Error())
				os.Exit(1)
			}
			n++
		}
	}
	log.Info("seed 완료: 대기열 오픈 시각", "shows", n)
}
