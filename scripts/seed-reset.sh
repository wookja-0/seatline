#!/usr/bin/env bash
# make seed-reset: 판매·선점을 seed 직후로 되돌린다(docs/data-model.md "seed"). 부하·테스트가 돌고 있지 않을 때 실행한다.
#   1) payment_db 결제·예약 사본, analytics_db 집계를 비운다
#   2) Redis queue:* 키를 지운다(오픈 시각은 seed가 다시 넣는다)
#   3) seed Job(SEED_RESET=true): reservation이 예약을 지우고 좌석을 AVAILABLE로(version+1, event.seats 발행) → catalog 캐시가 따라온다
#   계정·메일 기록(sent_mails)·outbox 이력은 그대로 둔다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
require_cluster
psql_db() { kc -n data exec -i postgres-0 -- psql -U postgres -v ON_ERROR_STOP=1 -qtA -d "$1" -c "$2"; }

log "payment_db: payments, reservation_projection 비움"
psql_db payment_db "TRUNCATE payments, reservation_projection"
log "analytics_db: sales, payment_attempts, hourly_sales, queue_admissions, reservation_index 비움"
psql_db analytics_db "TRUNCATE sales, payment_attempts, hourly_sales, queue_admissions, reservation_index"
log "Redis: queue:* 삭제"
n="$(kc -n data exec redis-0 -- sh -c "redis-cli --scan --pattern 'queue:*' | xargs -r -n 500 redis-cli del" | awk '{s+=$1} END {print s+0}')"
echo "삭제한 키 $n개"
SEED_RESET=true "$REPO_ROOT/scripts/seed.sh"
kc -n seatline logs job/seed -c reservation | grep -o '"released":[0-9]*' || true

log "event.seats 발행·catalog 반영 대기"
for _ in $(seq 1 60); do
  left="$(psql_db reservation_db "select count(*) from outbox where published_at is null")"
  [ "$left" = 0 ] && break
  sleep 2
done
[ "$left" = 0 ] || die "outbox 미발행 $left건이 남음(reservation relay 확인)"
sleep 5
ev="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')"
[ "${SEED_DEMO:-}" = true ] && { ok "seed-reset 완료(SEED_DEMO, $(now_kst))"; exit 0; }   # demo는 공연 1 좌석을 일부러 SOLD로 둔다
for sh in $(curl -s "$BASE_URL/api/events/$ev" | jq -r '.shows[].id'); do
  sold="$(curl -s "$BASE_URL/api/shows/$sh/seats?zone=2F" | jq '[.rows[].seats[] | select(.state != "AVAILABLE")] | length')"
  [ "$sold" = 0 ] || die "대표 공연 회차 $sh 2층에 AVAILABLE이 아닌 좌석 $sold개(catalog 캐시 반영 확인)"
done
ok "seed-reset 완료 ($(now_kst))"
