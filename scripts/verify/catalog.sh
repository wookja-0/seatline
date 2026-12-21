#!/usr/bin/env bash
# C1 C2: seed 결과를 Gateway API로 확인
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init catalog

c1() {
  req GET /api/events; expect "목록" 200 || return 1
  jq -r '.items[] | "\(.status)\t\(.title)"' <<<"$HTTP_BODY"
  [ "$(jq '.items|length' <<<"$HTTP_BODY")" = 8 ] || { echo "공연 수 8 아님"; return 1; }
  jq -e '[.items[]|select(.status=="OPEN")]|length==4' <<<"$HTTP_BODY" >/dev/null || { echo "OPEN 4 아님"; return 1; }
  jq -e '[.items[]|select(.status=="SOON")]|length==3' <<<"$HTTP_BODY" >/dev/null || { echo "SOON 3 아님"; return 1; }
  jq -e '[.items[]|select(.status=="SOLDOUT")]|length==1' <<<"$HTTP_BODY" >/dev/null || { echo "SOLDOUT 1 아님"; return 1; }
  local id; id="$(jq -r '.items[]|select(.title=="겨울 재즈 나이트")|.id' <<<"$HTTP_BODY")"
  req GET "/api/events/$id"; expect "공연 1 상세" 200 || return 1
  jq -r '.shows[]|.startsAt' <<<"$HTTP_BODY"
  jq -e '(.shows|length)==2 and .grades==[{"grade":"VIP","price":132000},{"grade":"R","price":99000},{"grade":"S","price":77000}]' <<<"$HTTP_BODY" >/dev/null \
    || { echo "공연 1 회차·가격 다름"; return 1; }
  echo "C1 ok"
}

c2() {
  req GET /api/events; local ev show z
  for ev in $(jq -r '.items[].id' <<<"$HTTP_BODY"); do
    for show in $(curl -s "$BASE_URL/api/events/$ev" | jq -r '.shows[].id'); do
      local vip=0 r=0 s=0 total=0 rows
      for z in A B C 2F; do
        rows="$(curl -s "$BASE_URL/api/shows/$show/seats?zone=$z")"
        vip=$((vip + $(jq '[.rows[]|select(.grade=="VIP")|.seats[]]|length' <<<"$rows")))
        r=$((r + $(jq '[.rows[]|select(.grade=="R")|.seats[]]|length' <<<"$rows")))
        s=$((s + $(jq '[.rows[]|select(.grade=="S")|.seats[]]|length' <<<"$rows")))
        if [ "$z" = 2F ]; then
          jq -e '(.rows|length)==20 and ([.rows[].seats|length]|unique)==[29] and .rows[0].name=="A" and .rows[19].name=="T"' <<<"$rows" >/dev/null || { echo "2층 배치 다름"; return 1; }
        else
          jq -e '(.rows|map(.name))==["A","B","C","D","E","F","G","H","I","J"] and ([.rows[].seats|length]|unique)==[14] and ([.rows[].seats[].no]|unique)==[range(1;15)] and (.rows[0:3]|all(.grade=="VIP")) and (.rows[3:7]|all(.grade=="R")) and (.rows[7:]|all(.grade=="S"))' <<<"$rows" >/dev/null \
            || { echo "$z 구역 배치 다름"; return 1; }
        fi
      done
      total=$((vip + r + s))
      echo "show $show: 합계 $total (VIP $vip · R $r · S $s)"
      [ "$total" = 1000 ] && [ "$vip" = 126 ] && [ "$r" = 168 ] && [ "$s" = 706 ] || { echo "좌석 수 다름"; return 1; }
    done
  done
  echo "C2 ok"
}

check C1 "seed 공연 8개(OPEN 4, SOON 3, SOLDOUT 1), 공연 1 회차 2개" c1
check C2 "회차당 1,000석 VIP 126 · R 168 · S 706, 구역·행·번호 규칙" c2
verify_done catalog
