// Package queue: 대기열(docs/domain-flows.md "대기열", Redis 키 docs/data-model.md "queue").
package queue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/redis/go-redis/v9"
	"github.com/twmb/franz-go/pkg/kgo"

	"seatline/kit/httpx"
	"seatline/kit/ids"
	"seatline/kit/kafkax"
	"seatline/kit/kst"
	"seatline/queue/internal/token"
)

var (
	ErrNotOpen    = httpx.E(409, "QUEUE_NOT_OPEN", "아직 예매가 열리지 않았어요.")
	ErrNotInQueue = httpx.E(404, "NOT_IN_QUEUE", "대기열에 없어요.")
)

type Producer interface {
	ProduceSync(ctx context.Context, rs ...*kgo.Record) kgo.ProduceResults
}

type Config struct {
	AdmitRate    int
	AdmissionTTL time.Duration
	HeartbeatTTL time.Duration
}

type Metrics struct {
	Waiting  *prometheus.GaugeVec
	Admitted *prometheus.CounterVec
}

func NewMetrics(reg prometheus.Registerer) *Metrics {
	m := &Metrics{
		Waiting:  prometheus.NewGaugeVec(prometheus.GaugeOpts{Name: "queue_waiting", Help: "현재 대기 인원"}, []string{"show_id"}),
		Admitted: prometheus.NewCounterVec(prometheus.CounterOpts{Name: "queue_admitted_total", Help: "입장 허용 수"}, []string{"show_id"}),
	}
	reg.MustRegister(m.Waiting, m.Admitted)
	return m
}

type Service struct {
	R      *redis.Client
	Signer *token.Signer
	Kafka  Producer
	Cfg    Config
	Log    *slog.Logger
	M      *Metrics
	Now    func() time.Time
	owner  string
}

func New(r *redis.Client, s *token.Signer, k Producer, cfg Config, log *slog.Logger, m *Metrics) *Service {
	return &Service{R: r, Signer: s, Kafka: k, Cfg: cfg, Log: log, M: m, Now: kst.Now, owner: ids.New()}
}

// Redis 키
func zsetKey(show string) string       { return "queue:" + show }
func hbzKey(show string) string        { return "queue:hbz:" + show }
func initialKey(show, u string) string { return "queue:initial:" + show + ":" + u }
func admittedKey(show, u string) string {
	return "queue:admitted:" + show + ":" + u
}
func tokenKey(show, u string) string { return "queue:token:" + show + ":" + u }
func peakKey(show string) string     { return "queue:peak:" + show }
func OpenKey(show string) string     { return "queue:open:" + show }

const showsKey = "queue:shows"
const lockKey = "queue:lock:admitter"

type EnterResult struct {
	Rank        int64 `json:"rank"`
	InitialRank int64 `json:"initialRank"`
	AdmitRate   int   `json:"admitRate"`
}

func (s *Service) openAt(ctx context.Context, show string) (time.Time, error) {
	if !ids.Valid(show) {
		return time.Time{}, httpx.ErrNotFound
	}
	v, err := s.R.Get(ctx, OpenKey(show)).Int64()
	if errors.Is(err, redis.Nil) {
		return time.Time{}, httpx.ErrNotFound
	} else if err != nil {
		return time.Time{}, err
	}
	return time.UnixMilli(v).In(kst.Loc), nil
}

// Enter: 멱등(이미 있으면 같은 순번). 대기 0명이고 이번 초에 여유가 있으면 바로 입장(Q7).
func (s *Service) Enter(ctx context.Context, show, user string) (EnterResult, error) {
	open, err := s.openAt(ctx, show)
	if err != nil {
		return EnterResult{}, err
	}
	now := s.Now()
	if now.Before(open) {
		return EnterResult{}, ErrNotOpen.With("openAt", kst.Format(open))
	}
	if n, err := s.R.Exists(ctx, tokenKey(show, user)).Result(); err != nil {
		return EnterResult{}, err
	} else if n == 1 { // 이미 입장 허용됨(유효한 토큰 있음)
		init, _ := s.R.Get(ctx, initialKey(show, user)).Int64()
		return EnterResult{Rank: 0, InitialRank: init, AdmitRate: s.Cfg.AdmitRate}, nil
	}
	res, err := enterScript.Run(ctx, s.R, []string{zsetKey(show), hbzKey(show), initialKey(show, user)}, user, now.UnixMilli()).Int64Slice()
	if err != nil {
		return EnterResult{}, err
	}
	s.R.SAdd(ctx, showsKey, show)
	r := EnterResult{Rank: res[0], InitialRank: res[1], AdmitRate: s.Cfg.AdmitRate}
	if card, err := s.R.ZCard(ctx, zsetKey(show)).Result(); err == nil {
		peakScript.Run(ctx, s.R, []string{peakKey(show)}, card)
	}
	if r.Rank == 1 {
		if n, _ := budgetScript.Run(ctx, s.R, []string{s.rateKey(show, now)}, 1, s.Cfg.AdmitRate).Int(); n == 1 {
			if removed, _ := s.R.ZRem(ctx, zsetKey(show), user).Result(); removed == 1 {
				if err := s.admit(ctx, show, []string{user}); err != nil {
					return EnterResult{}, err
				}
				r.Rank = 0
			}
		}
	}
	return r, nil
}

func (s *Service) rateKey(show string, now time.Time) string {
	return fmt.Sprintf("queue:rate:%s:%d", show, now.Unix())
}

type Status struct {
	State          string  `json:"state"`
	Rank           int64   `json:"rank,omitempty"`
	InitialRank    int64   `json:"initialRank,omitempty"`
	AdmitRate      int     `json:"admitRate,omitempty"`
	CheckedAt      string  `json:"checkedAt,omitempty"`
	AdmissionToken string  `json:"admissionToken,omitempty"`
	ExpiresAt      string  `json:"expiresAt,omitempty"`
	EtaSeconds     float64 `json:"etaSeconds,omitempty"`
}

// Status: 하트비트 갱신 후 순번, 입장 허용됐으면 토큰
func (s *Service) Status(ctx context.Context, show, user string) (Status, error) {
	if _, err := s.openAt(ctx, show); err != nil {
		return Status{}, err
	}
	now := s.Now()
	if v, err := s.R.Get(ctx, tokenKey(show, user)).Result(); err == nil {
		tok, exp, _ := strings.Cut(v, "\n")
		ms, _ := strconv.ParseInt(exp, 10, 64)
		return Status{State: "ADMITTED", AdmissionToken: tok, ExpiresAt: kst.Format(time.UnixMilli(ms))}, nil
	} else if !errors.Is(err, redis.Nil) {
		return Status{}, err
	}
	rank, err := s.R.ZRank(ctx, zsetKey(show), user).Result()
	if errors.Is(err, redis.Nil) {
		return Status{}, ErrNotInQueue
	} else if err != nil {
		return Status{}, err
	}
	s.R.ZAddXX(ctx, hbzKey(show), redis.Z{Score: float64(now.UnixMilli()), Member: user})
	init, _ := s.R.Get(ctx, initialKey(show, user)).Int64()
	return Status{State: "WAITING", Rank: rank + 1, InitialRank: init, AdmitRate: s.Cfg.AdmitRate, CheckedAt: kst.Format(now),
		EtaSeconds: float64(rank+1) / float64(s.Cfg.AdmitRate)}, nil
}

// Leave: 대기 취소(ZSET·하트비트·입장 정보 삭제)
func (s *Service) Leave(ctx context.Context, show, user string) error {
	if !ids.Valid(show) {
		return nil
	}
	p := s.R.TxPipeline()
	p.ZRem(ctx, zsetKey(show), user)
	p.ZRem(ctx, hbzKey(show), user)
	p.Del(ctx, initialKey(show, user), admittedKey(show, user), tokenKey(show, user))
	_, err := p.Exec(ctx)
	return err
}

type Stats struct {
	Waiting     int64   `json:"waiting"`
	PeakWaiting int64   `json:"peakWaiting"`
	AdmitRate   int     `json:"admitRate"`
	EtaSeconds  float64 `json:"etaSeconds"`
}

func (s *Service) Stats(ctx context.Context, show string) (Stats, error) {
	if _, err := s.openAt(ctx, show); err != nil {
		return Stats{}, err
	}
	w, err := s.R.ZCard(ctx, zsetKey(show)).Result()
	if err != nil {
		return Stats{}, err
	}
	peak, _ := s.R.Get(ctx, peakKey(show)).Int64()
	return Stats{Waiting: w, PeakWaiting: max(peak, w), AdmitRate: s.Cfg.AdmitRate, EtaSeconds: float64(w) / float64(s.Cfg.AdmitRate)}, nil
}

type Admission struct {
	Jti       string `json:"jti"`
	ExpiresAt string `json:"expiresAt"`
}

// Admission: 내부 API(reservation) — 현재 유효 jti
func (s *Service) Admission(ctx context.Context, show, user string) (Admission, error) {
	jti, err := s.R.Get(ctx, admittedKey(show, user)).Result()
	if errors.Is(err, redis.Nil) {
		return Admission{}, httpx.ErrNotFound
	} else if err != nil {
		return Admission{}, err
	}
	ttl, _ := s.R.PTTL(ctx, admittedKey(show, user)).Result()
	return Admission{Jti: jti, ExpiresAt: kst.Format(s.Now().Add(ttl))}, nil
}

// admit: 토큰 발급(이전 jti는 덮어써 무효), queue.admitted 발행
func (s *Service) admit(ctx context.Context, show string, users []string) error {
	now := s.Now()
	recs := make([]*kgo.Record, 0, len(users))
	p := s.R.TxPipeline()
	for _, u := range users {
		t, err := s.Signer.Issue(u, show, now, s.Cfg.AdmissionTTL)
		if err != nil {
			return err
		}
		p.Set(ctx, admittedKey(show, u), t.Jti, s.Cfg.AdmissionTTL)
		p.Set(ctx, tokenKey(show, u), t.Token+"\n"+strconv.FormatInt(t.ExpiresAt.UnixMilli(), 10), s.Cfg.AdmissionTTL)
		p.ZRem(ctx, hbzKey(show), u)
		env, _ := kafkax.NewEnvelope("queue.admitted", "queue", map[string]string{"showId": show, "userId": u, "jti": t.Jti, "expiresAt": kst.Format(t.ExpiresAt)})
		b, _ := json.Marshal(env)
		r := &kgo.Record{Topic: "queue.admitted", Key: []byte(u), Value: b}
		kafkax.Inject(ctx, r)
		recs = append(recs, r)
	}
	if _, err := p.Exec(ctx); err != nil {
		return err
	}
	s.M.Admitted.WithLabelValues(show).Add(float64(len(users)))
	if s.Kafka != nil && len(recs) > 0 {
		if err := s.Kafka.ProduceSync(ctx, recs...).FirstErr(); err != nil {
			s.Log.WarnContext(ctx, "queue.admitted 발행 실패", "err", err.Error()) // 입장 처리는 이미 끝났다(분석용 이벤트)
		}
	}
	return nil
}

// AdmitOnce: 회차마다 하트비트 만료자 제거 → 이번 초 여유만큼 ZPOPMIN → 입장. 입장시킨 수.
func (s *Service) AdmitOnce(ctx context.Context) (int, error) {
	shows, err := s.R.SMembers(ctx, showsKey).Result()
	if err != nil {
		return 0, err
	}
	now := s.Now()
	total := 0
	for _, show := range shows {
		cut := strconv.FormatInt(now.Add(-s.Cfg.HeartbeatTTL).UnixMilli(), 10)
		if stale, err := s.R.ZRangeArgs(ctx, redis.ZRangeArgs{Key: hbzKey(show), ByScore: true, Start: "-inf", Stop: "(" + cut}).Result(); err == nil && len(stale) > 0 {
			p := s.R.TxPipeline()
			for _, u := range stale {
				p.ZRem(ctx, zsetKey(show), u)
				p.ZRem(ctx, hbzKey(show), u)
				p.Del(ctx, initialKey(show, u))
			}
			_, _ = p.Exec(ctx)
		}
		n, err := budgetScript.Run(ctx, s.R, []string{s.rateKey(show, now)}, s.Cfg.AdmitRate, s.Cfg.AdmitRate).Int()
		if err != nil {
			return total, err
		}
		if n > 0 {
			popped, err := s.R.ZPopMin(ctx, zsetKey(show), int64(n)).Result()
			if err != nil {
				return total, err
			}
			users := make([]string, len(popped))
			for i, z := range popped {
				users[i] = z.Member.(string)
			}
			if len(users) > 0 {
				if err := s.admit(ctx, show, users); err != nil {
					return total, err
				}
				total += len(users)
			}
		}
		w, _ := s.R.ZCard(ctx, zsetKey(show)).Result()
		s.M.Waiting.WithLabelValues(show).Set(float64(w))
		peakScript.Run(ctx, s.R, []string{peakKey(show)}, w)
	}
	return total, nil
}

// RunAdmitter: 1초 주기. Redis 락(queue:lock:admitter)으로 레플리카 중 한 곳만 입장 처리(Q9).
func (s *Service) RunAdmitter(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	defer unlockScript.Run(context.Background(), s.R, []string{lockKey}, s.owner)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if !s.Leader(ctx) {
			continue
		}
		if _, err := s.AdmitOnce(ctx); err != nil && ctx.Err() == nil {
			s.Log.WarnContext(ctx, "admitter", "err", err.Error())
		}
	}
}

// Leader: 락을 잡았거나 이미 내 것이면 연장하고 true
func (s *Service) Leader(ctx context.Context) bool {
	ok, err := s.R.SetNX(ctx, lockKey, s.owner, 3*time.Second).Result()
	if err != nil {
		return false
	}
	if ok {
		return true
	}
	if v, _ := s.R.Get(ctx, lockKey).Result(); v == s.owner {
		s.R.PExpire(ctx, lockKey, 3*time.Second)
		return true
	}
	return false
}
