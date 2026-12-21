package catalog

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/redis/go-redis/v9"
)

// Redis 키(docs/data-model.md): catalog:seat:{showId} 해시(seatId → state:version),
// catalog:left:{showId} 해시(VIP|R|S → 잔여 수), catalog:ready(초기화 표시).
const readyKey = "catalog:ready"

func seatKey(showID string) string { return "catalog:seat:" + showID }
func leftKey(showID string) string { return "catalog:left:" + showID }

// applyScript: version이 더 클 때만 상태를 바꾸고 잔여 수를 조정한다(낮거나 같은 version은 무시, C5).
// 회차가 아직 초기화되지 않았으면(-1) 반영하지 않는다. 초기화 감시가 회차를 만든 뒤 토픽을 처음부터 다시 읽는다.
var applyScript = redis.NewScript(`
if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
local cur = redis.call('HGET', KEYS[1], ARGV[1])
local curState, curVer = 'AVAILABLE', -1
if cur then
  local i = string.find(cur, ':')
  curState = string.sub(cur, 1, i - 1)
  curVer = tonumber(string.sub(cur, i + 1))
end
local v = tonumber(ARGV[3])
if v <= curVer then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2] .. ':' .. ARGV[3])
if curState == 'AVAILABLE' and ARGV[2] ~= 'AVAILABLE' then
  redis.call('HINCRBY', KEYS[2], ARGV[4], -1)
elseif curState ~= 'AVAILABLE' and ARGV[2] == 'AVAILABLE' then
  redis.call('HINCRBY', KEYS[2], ARGV[4], 1)
end
return 1
`)

type Cache struct{ R *redis.Client }

// Apply는 event.seats 한 건을 반영한다. 반영했으면 true.
func (c *Cache) Apply(ctx context.Context, showID, seatID, state string, version int64, grade string) (bool, error) {
	n, err := applyScript.Run(ctx, c.R, []string{seatKey(showID), leftKey(showID)}, seatID, state, version, grade).Int()
	return n == 1, err
}

func (c *Cache) Ready(ctx context.Context) (bool, error) {
	n, err := c.R.Exists(ctx, readyKey).Result()
	return n == 1, err
}

// InitShow는 회차의 모든 좌석을 AVAILABLE:0, 잔여 수를 전체 수로 만든다(캐시가 비었을 때만 쓴다).
func (c *Cache) InitShow(ctx context.Context, showID string, seats []SeatInfo) error {
	fields := make([]any, 0, len(seats)*2)
	total := map[string]int{}
	for _, s := range seats {
		fields = append(fields, s.ID, "AVAILABLE:0")
		total[s.Grade]++
	}
	pipe := c.R.TxPipeline()
	pipe.Del(ctx, seatKey(showID), leftKey(showID))
	if len(fields) > 0 {
		pipe.HSet(ctx, seatKey(showID), fields...)
	}
	for _, g := range []string{"VIP", "R", "S"} {
		pipe.HSet(ctx, leftKey(showID), g, total[g])
	}
	_, err := pipe.Exec(ctx)
	return err
}

func (c *Cache) MarkReady(ctx context.Context) error { return c.R.Set(ctx, readyKey, "1", 0).Err() }

// States는 회차 좌석 상태(seatId → state).
func (c *Cache) States(ctx context.Context, showID string) (map[string]string, error) {
	m, err := c.R.HGetAll(ctx, seatKey(showID)).Result()
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(m))
	for id, v := range m {
		out[id] = strings.SplitN(v, ":", 2)[0]
	}
	return out, nil
}

// Left는 여러 회차의 등급별 잔여 수.
func (c *Cache) Left(ctx context.Context, showIDs []string) (map[string]map[string]int, error) {
	pipe := c.R.Pipeline()
	cmds := make([]*redis.MapStringStringCmd, len(showIDs))
	for i, id := range showIDs {
		cmds[i] = pipe.HGetAll(ctx, leftKey(id))
	}
	if _, err := pipe.Exec(ctx); err != nil && err != redis.Nil {
		return nil, err
	}
	out := map[string]map[string]int{}
	for i, id := range showIDs {
		m := map[string]int{}
		for g, v := range cmds[i].Val() {
			n, err := strconv.Atoi(v)
			if err != nil {
				return nil, fmt.Errorf("left %s/%s: %w", id, g, err)
			}
			m[g] = n
		}
		out[id] = m
	}
	return out, nil
}
