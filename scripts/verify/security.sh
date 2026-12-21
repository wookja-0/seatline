#!/usr/bin/env bash
# SEC9: 로그 전체에서 비밀번호·토큰 문자열 0건 (가입·로그인·예매·결제를 한 뒤 모든 컨테이너 로그 검색)
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init security

sec9() {
  new_user && hold_seats 1 1 && start_payment || return 1   # check는 set -e가 꺼진 채 부르므로 직접 중단한다
  pg_authorize approve
  req POST /api/payments/confirm "$(jq -nc --arg p "$PAY_ID" --arg t "$PG_TOKEN" --argjson a "$RES_AMOUNT" '{paymentId:$p,pgToken:$t,amount:$a}')" "$TOKEN"
  expect "결제 승인" 200 || return 1
  wait_reservation CONFIRMED || return 1
  sleep 3
  local sig="${TOKEN##*.}" logs n=0 pod c needle
  # 비밀번호, JWT 전체·서명, pgToken, DB 비밀번호
  local needles=("$USER_PASSWORD" "$TOKEN" "$sig" "$PG_TOKEN" "$(cat "$SECRETS_DIR/postgres/reservation")" "$(cat "$SECRETS_DIR/accounts/admin")")
  for pod in $(kc -n seatline get pods -o name); do
    for c in $(kc -n seatline get "$pod" -o jsonpath='{.spec.containers[*].name}'); do
      logs="$(kc -n seatline logs "$pod" -c "$c" --since=15m 2>/dev/null || true)"
      for needle in "${needles[@]}"; do
        [ -n "$needle" ] || continue
        if grep -qF -- "$needle" <<<"$logs"; then echo "발견: $pod/$c"; n=$((n + 1)); fi
      done
    done
  done
  echo "검색한 문자열 ${#needles[@]}종(값은 출력하지 않음), 발견 ${n}건"
  [ "$n" = 0 ]
}
check SEC9 "로그 전체에서 비밀번호·토큰 문자열 0건" sec9
verify_done security
