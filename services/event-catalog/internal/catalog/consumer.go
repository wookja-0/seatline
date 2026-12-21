package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/kafkax"
)

type SeatEvent struct {
	ShowID  string `json:"showId"`
	SeatID  string `json:"seatId"`
	Zone    string `json:"zone"`
	Grade   string `json:"grade"`
	State   string `json:"state"`
	Version int64  `json:"version"`
}

// HandleSeat는 event.seats 한 건을 캐시에 반영한다.
func (s *Service) HandleSeat(ctx context.Context, r *kgo.Record) (kafkax.Result, error) {
	if r.Value == nil { // compaction tombstone
		return kafkax.Duplicate, nil
	}
	var env kafkax.Envelope
	if err := json.Unmarshal(r.Value, &env); err != nil {
		s.Log.WarnContext(ctx, "event.seats: 잘못된 메시지", "offset", r.Offset)
		return kafkax.Duplicate, nil
	}
	var e SeatEvent
	if err := json.Unmarshal(env.Data, &e); err != nil || e.ShowID == "" || e.SeatID == "" {
		return kafkax.Duplicate, nil
	}
	switch e.State {
	case "AVAILABLE", "HELD", "SOLD":
	default:
		return kafkax.Duplicate, nil
	}
	applied, err := s.Cache.Apply(ctx, e.ShowID, e.SeatID, e.State, e.Version, e.Grade)
	if err != nil {
		return kafkax.Failed, fmt.Errorf("apply: %w", err)
	}
	if !applied {
		return kafkax.Duplicate, nil
	}
	// 반영한 이벤트마다 한 줄(trace_id로 한 예매의 서비스 로그를 모아 볼 수 있게, O7)
	s.Log.InfoContext(ctx, "event.seats 반영", "event_id", env.ID, "show_id", e.ShowID, "seat_id", e.SeatID, "state", e.State)
	return kafkax.OK, nil
}

// RunSeatSync: 캐시가 비어 있으면 초기화하고 event.seats(compacted)를 처음부터 읽는다.
// 실행 중 Redis가 비워지면(catalog:ready 없음) 다시 초기화하고 처음부터 다시 읽는다(C6).
// 커밋 없는 직접 소비라 레플리카마다 전부 읽지만, version 비교로 결과는 같다.
func (s *Service) RunSeatSync(ctx context.Context, brokers []string, m *kafkax.ConsumerMetrics, rebuildOnStart bool) {
	first := true
	for ctx.Err() == nil {
		ready, err := s.Cache.Ready(ctx)
		if err != nil {
			s.Log.WarnContext(ctx, "redis 확인 실패", "err", err.Error())
			sleep(ctx, 2*time.Second)
			continue
		}
		if !ready && (rebuildOnStart || !first) {
			if err := s.RebuildCache(ctx); err != nil {
				s.Log.ErrorContext(ctx, "seat cache 초기화 실패", "err", err.Error())
				sleep(ctx, 2*time.Second)
				continue
			}
		} else if ready {
			if _, err := s.InitMissing(ctx); err != nil {
				s.Log.ErrorContext(ctx, "seat cache 새 회차 초기화 실패", "err", err.Error())
				sleep(ctx, 2*time.Second)
				continue
			}
		}
		first = false
		cl, err := kgo.NewClient(kgo.SeedBrokers(brokers...), kgo.ConsumeTopics("event.seats"),
			kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()), kgo.ClientID("event-catalog"))
		if err != nil {
			s.Log.ErrorContext(ctx, "kafka client", "err", err.Error())
			sleep(ctx, 2*time.Second)
			continue
		}
		cctx, cancel := context.WithCancel(ctx)
		go func() { // Redis가 비워지거나 새 회차가 생기면 소비를 멈추고 초기화 후 처음부터 다시 읽는다
			t := time.NewTicker(3 * time.Second)
			defer t.Stop()
			for {
				select {
				case <-cctx.Done():
					return
				case <-t.C:
					if ok, err := s.Cache.Ready(cctx); err == nil && !ok {
						s.Log.WarnContext(cctx, "seat cache 비워짐: 다시 초기화")
						cancel()
						return
					}
					if m, err := s.MissingShows(cctx); err == nil && len(m) > 0 {
						cancel()
						return
					}
				}
			}
		}()
		c := &kafkax.Consumer{Client: cl, Log: s.Log, Metrics: m, Handle: s.HandleSeat, Retries: 3}
		c.Run(cctx)
		cancel()
		cl.Close()
	}
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}
