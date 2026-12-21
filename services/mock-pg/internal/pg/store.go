package pg

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"
)

// Redis 키(레플리카 2개가 상태를 공유, docs/data-model.md "mock-pg"):
//   pg:session:{id}   세션·결제 상태 JSON
//   pg:payment:{pid}  paymentId → sessionId
//   pg:token:{tok}    1회용 pgToken → paymentId (TTL 10분)
//   pg:idem:{key}     Idempotency-Key 첫 응답 (TTL 24시간)

type Session struct {
	SessionID  string    `json:"sessionId"`
	PaymentID  string    `json:"paymentId"`
	OrderID    string    `json:"orderId"`
	OrderName  string    `json:"orderName"`
	Amount     int       `json:"amount"`
	Method     string    `json:"method"`
	SuccessURL string    `json:"successUrl"`
	FailURL    string    `json:"failUrl"`
	ExpiresAt  time.Time `json:"expiresAt"`
	Status     string    `json:"status"` // READY AUTHORIZED DONE CANCELED EXPIRED
	ApprovedAt time.Time `json:"approvedAt,omitzero"`
	CanceledAt time.Time `json:"canceledAt,omitzero"`
}

type Store struct{ R *redis.Client }

var ErrNotFound = errors.New("not found")

const keep = 24 * time.Hour

func (s *Store) Save(ctx context.Context, x *Session) error {
	b, _ := json.Marshal(x)
	p := s.R.TxPipeline()
	p.Set(ctx, "pg:session:"+x.SessionID, b, keep)
	p.Set(ctx, "pg:payment:"+x.PaymentID, x.SessionID, keep)
	_, err := p.Exec(ctx)
	return err
}

func (s *Store) Session(ctx context.Context, id string) (*Session, error) {
	b, err := s.R.Get(ctx, "pg:session:"+id).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	var x Session
	return &x, json.Unmarshal(b, &x)
}

func (s *Store) ByPayment(ctx context.Context, pid string) (*Session, error) {
	id, err := s.R.Get(ctx, "pg:payment:"+pid).Result()
	if errors.Is(err, redis.Nil) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	return s.Session(ctx, id)
}

func (s *Store) PutToken(ctx context.Context, tok, pid string, ttl time.Duration) error {
	return s.R.Set(ctx, "pg:token:"+tok, pid, ttl).Err()
}

// TakeToken: 1회용. 꺼내면서 지운다.
func (s *Store) TakeToken(ctx context.Context, tok string) (string, error) {
	pid, err := s.R.GetDel(ctx, "pg:token:"+tok).Result()
	if errors.Is(err, redis.Nil) {
		return "", ErrNotFound
	}
	return pid, err
}

type IdemResponse struct {
	Status int             `json:"status"`
	Body   json.RawMessage `json:"body"`
}

func (s *Store) Idem(ctx context.Context, key string) (*IdemResponse, error) {
	b, err := s.R.Get(ctx, "pg:idem:"+key).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	var r IdemResponse
	return &r, json.Unmarshal(b, &r)
}

func (s *Store) SaveIdem(ctx context.Context, key string, r IdemResponse) error {
	b, _ := json.Marshal(r)
	return s.R.Set(ctx, "pg:idem:"+key, b, keep).Err()
}

// Lock: 같은 Idempotency-Key 동시 요청을 하나씩 처리
func (s *Store) Lock(ctx context.Context, key string) (func(), error) {
	k := "pg:idemlock:" + key
	for i := 0; i < 300; i++ {
		ok, err := s.R.SetNX(ctx, k, "1", 30*time.Second).Result()
		if err != nil {
			return nil, err
		}
		if ok {
			return func() { s.R.Del(context.Background(), k) }, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
	return nil, errors.New("idempotency lock timeout")
}
