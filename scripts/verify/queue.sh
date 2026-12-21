#!/usr/bin/env bash
# 클러스터 검증: 대기열(Q2 Q6 Q7 Q8 일부), 입장 토큰(SEC4, Gateway 경유), rate limit(SEC7)
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init queue

shows() { local ev; ev="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')"; curl -s "$BASE_URL/api/events/$ev" | jq -r ".shows[$1].id"; }

queue_flow() { # 진입 멱등·즉시 입장·상태·stats·대기 취소(클러스터)
  local show; show="$(shows 1)"
  new_user
  req POST "/api/queue/$show/enter" "" "$TOKEN"; expect "진입" 200
  local r1; r1="$(jq -c . <<<"$HTTP_BODY")"
  req POST "/api/queue/$show/enter" "" "$TOKEN"; expect "다시 진입(멱등)" 200
  [ "$(jq -c . <<<"$HTTP_BODY")" = "$r1" ] || { echo "두 번 진입 결과 다름 $r1 / $HTTP_BODY"; return 1; }
  admit_token "$show"
  echo "즉시 입장(대기 0명): 토큰 길이 ${#ADMISSION_TOKEN}"
  req GET "/api/queue/$show/stats"; expect "stats 공개" 200
  jq -e 'has("waiting") and has("peakWaiting") and has("admitRate") and has("etaSeconds")' <<<"$HTTP_BODY" >/dev/null || { echo "stats 필드"; return 1; }
  req DELETE "/api/queue/$show" "" "$TOKEN"; expect "대기 취소" 204
  req GET "/api/queue/$show/status" "" "$TOKEN"; expect "취소 후 상태" 404
  jq -e '.error.code=="NOT_IN_QUEUE"' <<<"$HTTP_BODY" >/dev/null || return 1
  # 오픈 전 회차(SOON 공연) → 409 QUEUE_NOT_OPEN
  local soon; soon="$(curl -s "$BASE_URL/api/events?status=SOON" | jq -r '.items[0].id' | xargs -I{} curl -s "$BASE_URL/api/events/{}" | jq -r '.shows[0].id')"
  req POST "/api/queue/$soon/enter" "" "$TOKEN"; expect "오픈 전 진입" 409
  jq -e '.error.code=="QUEUE_NOT_OPEN"' <<<"$HTTP_BODY" >/dev/null || return 1
  echo "QUEUE ok"
}

sec4() { # 입장 토큰 없이·다른 회차 토큰·재발급 전 토큰 → 403 ADMISSION_EXPIRED
  local show other seat old
  show="$(shows 1)"; other="$(shows 0)"
  seat="$(curl -s "$BASE_URL/api/shows/$show/seats?zone=2F" | jq -r '[.rows[].seats[]|select(.state=="AVAILABLE")][-1].seatId')"
  new_user
  try() { # 설명 admission-token
    EXTRA_CURL_ARGS=(); [ -n "$2" ] && EXTRA_CURL_ARGS=(-H "X-Admission-Token: $2")
    req POST /api/reservations "$(jq -nc --arg s "$show" --arg x "$seat" '{showId:$s,seatIds:[$x]}')" "$TOKEN"
    EXTRA_CURL_ARGS=()
    echo "$HTTP_STATUS $(jq -r '.error.code // .status' <<<"$HTTP_BODY") $1"
  }
  try "토큰 없이" ""; [ "$HTTP_STATUS" = 403 ] && jq -e '.error.code=="ADMISSION_EXPIRED"' <<<"$HTTP_BODY" >/dev/null
  admit_token "$other"; try "다른 회차 토큰" "$ADMISSION_TOKEN"; [ "$HTTP_STATUS" = 403 ]
  admit_token "$show"; old="$ADMISSION_TOKEN"
  req DELETE "/api/queue/$show" "" "$TOKEN"; admit_token "$show"   # 재발급
  try "재발급 전 토큰" "$old"; [ "$HTTP_STATUS" = 403 ]
  try "새 토큰" "$ADMISSION_TOKEN"; [ "$HTTP_STATUS" = 201 ]
  echo "SEC4 ok"
}

sec7() { # /api/queue/* 초당 600 요청 → 일부 429 (버킷 400, 초당 200)
  local show out; show="$(shows 1)"
  out="$RUN/sec7-k6.json"
  cat > "$RUN/sec7.js" <<JS
import http from "k6/http";
import { Counter } from "k6/metrics";
const c = new Counter("status_429"), ok = new Counter("status_2xx");
export const options = { scenarios: { s: { executor: "constant-arrival-rate", rate: 600, timeUnit: "1s", duration: "5s", preAllocatedVUs: 200, maxVUs: 400 } } };
export default function () { const r = http.get("$BASE_URL/api/queue/$show/stats"); if (r.status === 429) c.add(1); else if (r.status < 300) ok.add(1); }
JS
  k6 run --quiet --summary-export "$out" "$RUN/sec7.js" >/dev/null 2>&1 || true
  local n429 n2xx; n429="$(jq '.metrics.status_429.count // 0' "$out")"; n2xx="$(jq '.metrics.status_2xx.count // 0' "$out")"
  echo "초당 600 × 5초: 2xx $n2xx, 429 $n429"
  [ "$n429" -gt 0 ] && [ "$n2xx" -gt 0 ]
  # 다른 경로는 제한 없음
  req GET /api/events; expect "/api/events 는 제한 없음" 200
}

check Q-cluster "대기열 진입 멱등·즉시 입장·stats·취소·오픈 전(클러스터)" queue_flow
check SEC4 "입장 토큰 없이·다른 회차·재발급 전 토큰 403 ADMISSION_EXPIRED(Gateway)" sec4
check SEC7 "/api/queue/* 초당 600 요청 → 일부 429" sec7
verify_done queue
