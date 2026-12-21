#!/usr/bin/env bash
# 예매 Saga(클러스터, curl): 확정·결제 실패 보상·환불·만료와 메일
#   N8 확정 → M1 20초 안 / N9 결제 3회 실패(M2)·선점 만료(M3)·환불(M4) / X3 짧은 TTL 만료
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
# shellcheck source=scripts/lib/mailpit.sh
. "$REPO_ROOT/scripts/lib/mailpit.sh"
require_cluster
verify_init saga

confirm_flow() { # 예약 → 결제 → 승인 → 확정
  new_user; hold_seats "${1:-1}" "${2:-1}"; start_payment; pg_authorize approve
  req POST /api/payments/confirm "$(jq -nc --arg p "$PAY_ID" --arg t "$PG_TOKEN" --argjson a "$RES_AMOUNT" '{paymentId:$p,pgToken:$t,amount:$a}')" "$TOKEN"
  expect "confirm" 200 || return 1
  wait_reservation CONFIRMED
}

n8() {
  confirm_flow 2 || return 1
  echo "reservation $RES_ID CONFIRMED"
  local id; id="$(mailpit_wait "$USER_EMAIL" M1 20)" || { echo "M1 20초 안에 안 옴"; return 1; }
  echo "M1 $id: $(curl -s "$MAILPIT_URL/api/v1/message/$id" | jq -r .Subject)"
  [ "$(mailpit_count "$USER_EMAIL" M1)" = 1 ] || { echo "M1이 1통이 아님"; return 1; }
  echo "N8 ok"
}

n9() {
  local i id
  # 결제 3회 실패 → PAYMENT_FAILED, M2
  new_user; hold_seats 1 1
  for i in 1 2 3; do
    start_payment; pg_authorize declined
    req POST "/api/payments/$PAY_ID/fail" '{"code":"CARD_DECLINED"}' "$TOKEN"; expect "fail $i" 200 || return 1
    [ "$i" -lt 3 ] && sleep 1
  done
  wait_reservation CANCELLED || return 1
  echo "사유: $(curl -s "$BASE_URL/api/reservations/$RES_ID" -H "Authorization: Bearer $TOKEN" | jq -r '.reason + " / failures " + (.paymentFailures|tostring)')"
  id="$(mailpit_wait "$USER_EMAIL" M2 20)" || { echo "M2 안 옴"; return 1; }; echo "M2 $id"
  # 확정 후 취소 → REFUNDED, M4
  confirm_flow 1 1 || return 1
  req DELETE "/api/reservations/$RES_ID" "" "$TOKEN"; expect "확정 예약 취소" 200 || return 1
  jq -e '.reason=="REFUNDED"' <<<"$HTTP_BODY" >/dev/null || { echo "사유가 REFUNDED 아님"; return 1; }
  local p
  for i in $(seq 1 40); do
    p="$(curl -s "$BASE_URL/api/payments/$PAY_ID" -H "Authorization: Bearer $TOKEN" | jq -r .status)"; [ "$p" = REFUNDED ] && break; sleep 0.5
  done
  echo "결제 상태 $p"; [ "$p" = REFUNDED ] || return 1
  id="$(mailpit_wait "$USER_EMAIL" M4 20)" || { echo "M4 안 옴"; return 1; }; echo "M4 $id"
  echo "N9(M2·M4) ok — M3은 X3에서"
}

x3() { # HOLD_TTL=30s, EXPIRY_INTERVAL=5s 에서 40초 안에 만료 + M3
  OVERRIDES=test SVC=reservation,expiry-worker "$REPO_ROOT/scripts/deploy.sh" >/dev/null
  local rc=0 t0 id
  new_user; hold_seats 1 1; t0=$(date +%s)
  echo "HOLD_TTL=30s 선점 $RES_ID, holdExpiresAt $(jq -r .holdExpiresAt <<<"$HTTP_BODY")"
  if wait_reservation CANCELLED 45; then
    echo "$(( $(date +%s) - t0 ))초 뒤 취소: $(curl -s "$BASE_URL/api/reservations/$RES_ID" -H "Authorization: Bearer $TOKEN" | jq -r .reason)"
    if id="$(mailpit_wait "$USER_EMAIL" M3 20)"; then echo "M3 $id"; else echo "M3 안 옴"; rc=1; fi
    [ $(( $(date +%s) - t0 )) -le 40 ] || { echo "40초 넘음"; rc=1; }
  else
    rc=1
  fi
  SVC=reservation,expiry-worker "$REPO_ROOT/scripts/deploy.sh" >/dev/null   # 원래 값으로
  return $rc
}

check N8 "실제 예매 → 확정, 20초 안에 M1 1통" n8
check N9 "결제 3회 실패 M2, 환불 M4(만료 M3은 X3)" n9
check X3 "HOLD_TTL=30s·EXPIRY_INTERVAL=5s 에서 40초 안에 만료, M3" x3
verify_done saga
