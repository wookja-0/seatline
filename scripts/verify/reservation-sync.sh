#!/usr/bin/env bash
# 동기 예약 흐름(클러스터): scripts/e2e-sync.sh + 좌석 지도 반영 + 동시 선점(Gateway 경유)
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init reservation-sync

flow() {
  local r show seat i st
  r="$("$REPO_ROOT/scripts/e2e-sync.sh" 2)"; echo "$r"
  jq -e '.status=="HELD"' <<<"$r" >/dev/null || return 1
  show="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id' | xargs -I{} curl -s "$BASE_URL/api/events/{}" | jq -r '.shows[0].id')"
  seat="$(jq -r '.seats[0]' <<<"$r")"   # zone-row-no
  for i in $(seq 1 20); do
    st="$(curl -s "$BASE_URL/api/shows/$show/seats?zone=${seat%%-*}" | jq -r --arg row "$(cut -d- -f2 <<<"$seat")" --argjson no "$(cut -d- -f3 <<<"$seat")" '.rows[]|select(.name==$row)|.seats[]|select(.no==$no)|.state')"
    [ "$st" = SOLD ] || [ "$st" = HELD ] && break
    sleep 0.5
  done
  echo "좌석 $seat 지도 상태: $st (event.seats → catalog 캐시)"
  [ "$st" = SOLD ] || [ "$st" = HELD ] || return 1
}

rv2() { # 같은 좌석에 사용자 20명이 동시에 예약 → 1건만 성공
  local show seat i ok=0 conflict=0 other=0 tokens=() codes
  show="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id' | xargs -I{} curl -s "$BASE_URL/api/events/{}" | jq -r '.shows[1].id')"
  seat="$(curl -s "$BASE_URL/api/shows/$show/seats?zone=2F" | jq -r '[.rows[].seats[]|select(.state=="AVAILABLE")][0].seatId')"
  local adm=()
  for i in $(seq 1 20); do new_user >/dev/null; admit_token "$show" >/dev/null; tokens+=("$TOKEN"); adm+=("$ADMISSION_TOKEN"); done
  codes="$(for i in "${!tokens[@]}"; do
    curl -s -o /dev/null -w '%{http_code}\n' -X POST "$BASE_URL/api/reservations" -H "Authorization: Bearer ${tokens[$i]}" \
      -H "X-Admission-Token: ${adm[$i]}" -H 'Content-Type: application/json' -d "{\"showId\":\"$show\",\"seatIds\":[\"$seat\"]}" &
  done; wait)"
  for c in $codes; do case "$c" in 201) ok=$((ok + 1)) ;; 409) conflict=$((conflict + 1)) ;; *) other=$((other + 1)) ;; esac; done
  echo "동시 20건: 성공 $ok, 409 $conflict, 그 밖 $other"
  [ "$ok" = 1 ] && [ "$conflict" = 19 ]
}

check SYNC1 "e2e-sync.sh: 가입→로그인→좌석→예약, 좌석 지도 반영" flow
check RV2 "동시 선점(Gateway 경유 20명) 1건만 성공" rv2
verify_done reservation-sync
