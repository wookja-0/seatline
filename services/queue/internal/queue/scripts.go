package queue

import "github.com/redis/go-redis/v9"

// enterScript: 멱등 진입. KEYS: zset, hbz, initial  ARGV: userId, nowMs
// 반환: {rank(1부터), initialRank, 새로 들어왔는지(1/0)}
var enterScript = redis.NewScript(`
local r = redis.call('ZRANK', KEYS[1], ARGV[1])
local added = 0
if not r then
  redis.call('ZADD', KEYS[1], ARGV[2], ARGV[1])
  r = redis.call('ZRANK', KEYS[1], ARGV[1])
  redis.call('SET', KEYS[3], r + 1, 'EX', 86400)
  added = 1
end
redis.call('ZADD', KEYS[2], ARGV[2], ARGV[1])
local init = tonumber(redis.call('GET', KEYS[3]) or (r + 1))
return {r + 1, init, added}
`)

// budgetScript: 이번 1초 구간에 더 입장시킬 수 있는 수를 예약한다. KEYS: rate key  ARGV: want, limit
// 반환: 실제로 예약한 수
var budgetScript = redis.NewScript(`
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local n = math.min(tonumber(ARGV[1]), tonumber(ARGV[2]) - used)
if n <= 0 then return 0 end
redis.call('INCRBY', KEYS[1], n)
redis.call('EXPIRE', KEYS[1], 3)
return n
`)

// peakScript: 최대 대기 인원 갱신
var peakScript = redis.NewScript(`
local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
if tonumber(ARGV[1]) > cur then redis.call('SET', KEYS[1], ARGV[1]) return tonumber(ARGV[1]) end
return cur
`)

// unlockScript: 내 락일 때만 해제
var unlockScript = redis.NewScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`)
