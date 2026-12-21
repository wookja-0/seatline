#!/usr/bin/env bash
# RV11: 초과 판매 0건(부하 후에도). reservation_db 에 oversell.sql 실행
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init oversell
rv11() {
  local out n
  out="$(kc -n data exec -i postgres-0 -- psql -U postgres -d reservation_db -tA -F' ' < "$REPO_ROOT/scripts/verify/oversell.sql")"
  n="$(grep -c . <<<"$out" || true)"
  echo "초과 판매 좌석 ${n}개"; [ -n "$out" ] && echo "$out"
  echo "CONFIRMED 예약 $(kc -n data exec postgres-0 -- psql -U postgres -d reservation_db -tAc "select count(*) from reservations where status='CONFIRMED'")건"
  [ "$n" = 0 ]
}
check RV11 "같은 seat_id의 CONFIRMED 2건 이상 0" rv11
verify_done oversell
