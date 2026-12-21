#!/usr/bin/env bash
# 동기 구간 흐름(curl): 가입 → 로그인 → 좌석 조회 → (대기열 입장) → 예약. 성공하면 예약 JSON을 출력.
#   scripts/e2e-sync.sh [좌석 수(기본 2)]
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/http.sh"
n="${1:-2}"
new_user
echo "1. 가입·로그인: $USER_EMAIL" >&2
req GET "/api/events?featured=true"; expect "공연 목록" 200 >&2
ev="$(jq -r '.items[0].id' <<<"$HTTP_BODY")"
req GET "/api/events/$ev"; shows="$(jq -r '.shows[].id' <<<"$HTTP_BODY")"
seats="[]"
for show in $shows; do   # 부하 테스트 뒤처럼 첫 회차가 매진일 수 있어 빈 좌석이 있는 회차·구역을 찾는다
  for z in B A C 2F; do
    req GET "/api/shows/$show/seats?zone=$z"
    seats="$(jq -c --argjson n "$n" '[.rows[].seats[]|select(.state=="AVAILABLE")|.seatId][:$n]' <<<"$HTTP_BODY")"
    [ "$(jq length <<<"$seats")" = "$n" ] && break 2
  done
done
[ "$(jq length <<<"$seats")" = "$n" ] || { echo "빈 좌석 $n개가 있는 회차가 없음(make seed-reset으로 초기화)" >&2; exit 1; }
echo "2. 좌석 조회: show $show zone $z, 빈 좌석 $n개" >&2
admit_token "$show" >&2   # 대기열 → 입장 토큰(예약에 필요)
EXTRA_CURL_ARGS=(-H "X-Admission-Token: $ADMISSION_TOKEN")
req POST /api/reservations "$(jq -nc --arg s "$show" --argjson ids "$seats" '{showId:$s,seatIds:$ids}')" "$TOKEN"
EXTRA_CURL_ARGS=()
expect "3. 예약" 201 >&2 || exit 1
echo "$HTTP_BODY" | jq -c '{id, code, status, amount, seats: [.seats[]|"\(.zone)-\(.row)-\(.no)"]}'
