#!/usr/bin/env bash
# make seed-demo: 데모 화면용 판매 상태(docs/data-model.md, A6). 일반 테스트 전에는 make seed-reset.
#   1) seed-reset + reservation SEED_DEMO: 공연 1 회차별 좌석 SOLD(잔여 312 / 541, event.seats로 catalog 반영)
#   2) analytics: 판매 1,147석(좌석 1장 = 1행), 결제 시도 1,185건(완료 1,147 · 거절 17 · 이탈 21), 시간대별 매수(오픈 20시부터)
#   3) Redis queue:peak(오픈 직후 최대 4,812명)
#   확정 이벤트를 만들지 않으므로 메일은 나가지 않는다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
require_cluster
SEED_DEMO=true "$REPO_ROOT/scripts/seed-reset.sh"
kc -n seatline logs job/seed -c reservation | grep -o '"sold":[0-9]*' || true

ev="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')"
read -r s1 s2 <<<"$(curl -s "$BASE_URL/api/events/$ev" | jq -r '[.shows[0].id, .shows[1].id] | join(" ")')"
open_at="$(curl -s "$BASE_URL/api/events/$ev" | jq -r .openAt)"
log "analytics_db: 공연 $ev 판매·결제·시간대별(오픈 $open_at)"
kc -n data exec -i postgres-0 -- psql -U postgres -v ON_ERROR_STOP=1 -q -d analytics_db \
  -v ev="$ev" -v s1="$s1" -v s2="$s2" -v open="$open_at" <<'SQL'
BEGIN;
-- 등급 가격은 seeddata 공연 1(VIP 132,000 · R 99,000 · S 77,000), 판매 수는 seedlib.DemoSold
INSERT INTO sales (reservation_id, event_id, show_id, amount, grade_counts, confirmed_at)
SELECT gen_random_uuid(), :'ev', x.show::uuid, x.price, jsonb_build_object(x.grade, 1), :'open'::timestamptz + interval '1 hour'
FROM (VALUES (:'s1', 'VIP', 108, 132000), (:'s1', 'R', 64, 99000), (:'s1', 'S', 516, 77000),
             (:'s2', 'VIP', 80, 132000), (:'s2', 'R', 81, 99000), (:'s2', 'S', 298, 77000)) AS x(show, grade, n, price),
     generate_series(1, x.n);
-- 결제 시도: 완료는 판매 1행마다 1건, 실패는 1회차 24(거절 10 · 이탈 14) · 2회차 14(거절 7 · 이탈 7)
INSERT INTO payment_attempts (payment_id, reservation_id, event_id, show_id, status, reason, created_at, finished_at)
SELECT gen_random_uuid(), reservation_id, event_id, show_id, 'DONE', NULL, confirmed_at, confirmed_at FROM sales WHERE event_id = :'ev';
INSERT INTO payment_attempts (payment_id, reservation_id, event_id, show_id, status, reason, created_at, finished_at)
SELECT gen_random_uuid(), gen_random_uuid(), :'ev', x.show::uuid, 'FAILED', x.reason, :'open'::timestamptz + interval '1 hour', :'open'::timestamptz + interval '1 hour'
FROM (VALUES (:'s1', 'CARD_DECLINED', 10), (:'s1', 'USER_CANCELED', 14), (:'s2', 'CARD_DECLINED', 7), (:'s2', 'USER_CANCELED', 7)) AS x(show, reason, n),
     generate_series(1, x.n);
-- 시간대별: 20시 412 · 21시 233 · … · 10시 60, 합계 1,147
INSERT INTO hourly_sales (event_id, hour_start, count)
SELECT :'ev', :'open'::timestamptz + make_interval(hours => x.h), x.n
FROM (VALUES (0, 412), (1, 233), (2, 148), (3, 97), (4, 61), (5, 38), (6, 22), (7, 14), (11, 9), (12, 12), (13, 41), (14, 60)) AS x(h, n);
COMMIT;
SQL
log "Redis: queue:peak:$s1 = 4812"
kc -n data exec redis-0 -- redis-cli set "queue:peak:$s1" 4812 >/dev/null

curl -s "$BASE_URL/api/events/$ev" | jq -c '[.shows[] | {startsAt, left: ([.left[]] | add)}]'
ok "seed-demo 완료 ($(now_kst)). 되돌리기: make seed-reset"
