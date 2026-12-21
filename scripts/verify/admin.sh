#!/usr/bin/env bash
# 클러스터 검증: admin API(A5), admin 아닌 계정의 analytics 접근(SEC3), seed-demo 수치(A6, DEMO=1일 때만)
#   A6: make seed-demo && DEMO=1 make verify FEATURE=admin && make seed-reset
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init admin
EV="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')"
admin_token() {
  req POST /api/auth/login "$(jq -nc --arg p "$(cat "$SECRETS_DIR/accounts/admin")" '{email:"admin@seatline.local",password:$p}')"
  [ "$HTTP_STATUS" = 200 ] || { echo "admin 로그인 $HTTP_STATUS"; return 1; }
  ADMIN_TOKEN="$(jq -r .accessToken <<<"$HTTP_BODY")"
}

admin_api() { # A5: admin 200, 일반 403, 토큰 없음 403(Gateway, docs/istio.md 2), 없는 공연 404
  admin_token
  local p
  for p in "/api/analytics/shows/$EV/sales" "/api/analytics/shows/$EV/hourly" /api/analytics/top-shows; do
    req GET "$p" "" "$ADMIN_TOKEN"; expect "admin $p" 200
  done
  jq -e 'has("sold") and has("capacity") and has("payment") and (.shows|length)==2' <<<"$(curl -s "$BASE_URL/api/analytics/shows/$EV/sales" -H "Authorization: Bearer $ADMIN_TOKEN")" >/dev/null || { echo "sales 응답 모양"; return 1; }
  new_user
  req GET "/api/analytics/shows/$EV/sales" "" "$TOKEN"; expect "일반 사용자" 403
  req GET "/api/analytics/shows/$EV/sales"; expect "토큰 없음(Gateway)" 403
  req GET "/api/analytics/shows/$EV/sales" "" "x.y.z"; expect "서명이 틀린 토큰" 401
  req GET "/api/analytics/shows/00000000-0000-7000-8000-000000000000/sales" "" "$ADMIN_TOKEN"; expect "없는 공연" 404
}

sec3() { # SEC3: admin 아닌 계정으로 /api/analytics/* 전부 403
  new_user
  local p
  for p in "/api/analytics/shows/$EV/sales" "/api/analytics/shows/$EV/hourly" /api/analytics/top-shows; do
    req GET "$p" "" "$TOKEN"; expect "일반 사용자 $p" 403   # Gateway AuthorizationPolicy(role=admin)가 막는다(평문 RBAC 본문)
  done
}

demo_numbers() { # A6: make seed-demo가 넣은 데모 수치
  admin_token
  local s h q
  s="$(curl -s "$BASE_URL/api/analytics/shows/$EV/sales" -H "Authorization: Bearer $ADMIN_TOKEN")"
  jq -c '{sold,capacity,revenue,payment,shows:[.shows[]|{sold,left,revenue,paymentFailures}]}' <<<"$s"
  jq -e '.sold==1147 and .capacity==2000 and .revenue==101849000
    and .payment.attempts==1185 and .payment.declined==17 and .payment.abandoned==21
    and ([.shows[]|.left]==[312,541]) and ([.shows[]|.revenue]==[60324000,41525000]) and ([.shows[]|.paymentFailures]==[24,14])' <<<"$s" >/dev/null \
    || { echo "sales 수치가 seed-demo와 다름"; return 1; }
  h="$(curl -s "$BASE_URL/api/analytics/shows/$EV/hourly" -H "Authorization: Bearer $ADMIN_TOKEN")"
  jq -e '.buckets[0]=={"hour":"20","count":412} and ([.buckets[].count]|add)==1147' <<<"$h" >/dev/null || { echo "hourly $h"; return 1; }
  q="$(curl -s "$BASE_URL/api/events/$EV" | jq -r '.shows[0].id' | xargs -I{} curl -s "$BASE_URL/api/queue/{}/stats")"
  jq -e '.peakWaiting==4812' <<<"$q" >/dev/null || { echo "queue stats $q"; return 1; }
  echo "A6 ok"
}

check A5 "admin API: admin 200, 일반 403, 토큰 없음 403(Gateway)·변조 401, 없는 공연 404" admin_api
check SEC3 "admin 아닌 계정 /api/analytics/* 403(Gateway role=admin)" sec3
[ "${DEMO:-}" = 1 ] && check A6 "seed-demo 수치(1,147/2,000, 101,849,000원, 시도 1,185, 20시 412, 최대 대기 4,812)" demo_numbers
verify_done admin
