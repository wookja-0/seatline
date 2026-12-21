#!/usr/bin/env bash
# SV2(구현된 엔드포인트) AU2 경계 C3 C4 RV3 RV4 SV3(trace_id 비어 있지 않음): Gateway 경유 동기 구간 API 점검
# 결과 ID는 기존 기록을 덮지 않도록 "<ID>-gw"로 남긴다.
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init sync-api

# 오류 형식: 최상위 키는 error 하나, code·message 문자열
shape() { jq -e '(keys==["error"]) and (.error.code|type=="string") and (.error.message|type=="string")' <<<"$HTTP_BODY" >/dev/null || { echo "오류 형식 불일치: ${HTTP_BODY:0:200}"; return 1; }; }
err() { # 설명 상태 코드
  expect "$1" "$2" || return 1; shape || return 1
  [ "$(jq -r .error.code <<<"$HTTP_BODY")" = "$3" ] || { echo "$1: code 기대 $3 실제 $(jq -r .error.code <<<"$HTTP_BODY")"; return 1; }
}
signup() { req POST /api/users "$(jq -nc --arg e "$1" --arg p "$2" --arg n "$3" '{email:$e,password:$p,name:$n}')"; }
rep() { local s="" i; for ((i = 0; i < $2; i++)); do s+="$1"; done; printf '%s' "$s"; }

au2() {
  local n e; n="$(date +%s)$RANDOM"
  for bad in "plain" "a@" "@b.com" "a b@c.com"; do signup "$bad" "12345678" "홍" ; err "이메일 '$bad'" 400 VALIDATION_FAILED || return 1
    jq -e '.error.details.fields|has("email")' <<<"$HTTP_BODY" >/dev/null || return 1; done
  signup "a$n@example.com" "$(rep x 7)" "홍"; err "비밀번호 7자" 400 VALIDATION_FAILED || return 1
  signup "a$n@example.com" "$(rep x 73)" "홍"; err "비밀번호 73자" 400 VALIDATION_FAILED || return 1
  signup "a$n@example.com" "" "홍"; err "비밀번호 빈 값" 400 VALIDATION_FAILED || return 1
  signup "a$n@example.com" "12345678" ""; err "이름 0자" 400 VALIDATION_FAILED || return 1
  signup "a$n@example.com" "12345678" "$(rep 가 21)"; err "이름 21자" 400 VALIDATION_FAILED || return 1
  req POST /api/users '{}'; err "빈 본문" 400 VALIDATION_FAILED || return 1
  jq -e '.error.details.fields|has("email") and has("password") and has("name")' <<<"$HTTP_BODY" >/dev/null || { echo "필드별 사유 누락"; return 1; }
  signup "b$n@example.com" "$(rep x 8)" "홍"; expect "비밀번호 8자 경계" 201 || return 1
  signup "c$n@example.com" "$(rep x 72)" "$(rep 가 20)"; expect "비밀번호 72자·이름 20자 경계" 201 || return 1
  signup "d$n@example.com" "12345678" "a"; expect "이름 1자 경계" 201 || return 1
  e="D$n@EXAMPLE.com"; signup "$e" "12345678" "a"; err "대소문자만 다른 중복 이메일" 409 EMAIL_TAKEN || return 1
  echo "AU2 경계 ok"
}

errors() {
  new_user
  req POST /api/auth/login "$(jq -nc --arg e "$USER_EMAIL" '{email:$e,password:"wrong-password"}')"; err "틀린 비밀번호" 401 INVALID_CREDENTIALS || return 1
  local m1="$HTTP_BODY"
  req POST /api/auth/login '{"email":"nobody-nobody@example.com","password":"wrong-password"}'; err "없는 이메일" 401 INVALID_CREDENTIALS || return 1
  [ "$m1" = "$HTTP_BODY" ] || { echo "두 401 본문이 다름"; return 1; }
  req POST /api/auth/login '{}'; err "로그인 빈 본문" 400 VALIDATION_FAILED || return 1
  req GET /api/events/00000000-0000-7000-8000-000000000000; err "없는 공연" 404 NOT_FOUND || return 1
  req GET /api/shows/00000000-0000-7000-8000-000000000000/seats; err "없는 회차" 404 NOT_FOUND || return 1
  req GET "/api/events?status=BAD"; err "잘못된 status" 400 VALIDATION_FAILED || return 1
  req GET "/api/events?status=OPEN"; local ev; ev="$(jq -r '.items[0].id' <<<"$HTTP_BODY")"
  req GET "/api/events/$ev"; local show; show="$(jq -r '.shows[0].id' <<<"$HTTP_BODY")"
  req GET "/api/shows/$show/seats?zone=X"; err "잘못된 zone" 400 VALIDATION_FAILED || return 1
  echo "SV2 ok"
}

# 빈 좌석 n개 JSON 배열. 선택한 zone에서 구한다.
pick() { local n="$1" z s; for z in 2F A C B; do req GET "/api/shows/$SHOW/seats?zone=$z"
  s="$(jq -c --argjson n "$n" '[.rows[].seats[]|select(.state=="AVAILABLE")|.seatId][:$n]' <<<"$HTTP_BODY")"
  [ "$(jq length <<<"$s")" = "$n" ] && { echo "$s"; return 0; }; done; return 1; }
# 예약: 그 사용자로 대기열에 들어가 입장 토큰을 받은 뒤 요청
hold() {
  local saved="${TOKEN:-}"
  TOKEN="$2"; admit_token "$SHOW" >/dev/null || return 1
  EXTRA_CURL_ARGS=(-H "X-Admission-Token: $ADMISSION_TOKEN")
  req POST /api/reservations "$(jq -nc --arg s "$SHOW" --argjson ids "$1" '{showId:$s,seatIds:$ids}')" "$2"
  EXTRA_CURL_ARGS=(); TOKEN="$saved"
}

reserve() {
  local a b ids5 rid
  req GET "/api/events?status=OPEN"; local ev; ev="$(jq -r '.items[0].id' <<<"$HTTP_BODY")"
  req GET "/api/events/$ev"; SHOW="$(jq -r '.shows[1].id // .shows[0].id' <<<"$HTTP_BODY")"
  new_user; a="$TOKEN"; local aid="$USER_ID"
  new_user; b="$TOKEN"
  ids5="$(pick 5)"; hold "$ids5" "$a"; err "RV4 5석 요청" 400 TOO_MANY_SEATS || return 1
  hold '[]' "$a"; err "좌석 0개" 400 VALIDATION_FAILED || return 1
  local two; two="$(pick 2)"; hold "$two" "$a"; expect "A 2석 선점" 201 || return 1
  rid="$(jq -r .id <<<"$HTTP_BODY")"
  jq -e '(.status|IN("HELD","CONFIRMED")) and (.holdExpiresAt|test("\\+09:00$")) and (.code|test("^R-[0-9A-F]{8}$")) and (.seats|length==2)' <<<"$HTTP_BODY" >/dev/null || { echo "Reservation 본문: ${HTTP_BODY:0:300}"; return 1; }
  local other; other="$(pick 4 | jq -c --argjson t "$two" '[.[]|select(. as $x|($t|index($x))|not)][:1]')"
  hold "$other" "$a"; err "RV3 같은 회차 HELD 2개" 409 ACTIVE_HOLD_EXISTS || return 1
  [ "$(jq -r .error.details.reservationId <<<"$HTTP_BODY")" = "$rid" ] || { echo "details.reservationId 불일치"; return 1; }
  hold "$two" "$b"; err "다른 사용자가 같은 좌석" 409 SEAT_NOT_AVAILABLE || return 1
  jq -e --argjson s "$two" '.error.details.seatIds|sort==($s|sort)' <<<"$HTTP_BODY" >/dev/null || { echo "details.seatIds 불일치: $HTTP_BODY"; return 1; }
  req GET "/api/reservations/$rid" "" "$b"; err "남의 예약 조회" 403 FORBIDDEN || return 1
  req GET "/api/reservations/00000000-0000-7000-8000-000000000000" "" "$a"; err "없는 예약" 404 NOT_FOUND || return 1
  req GET /api/reservations "" "$b"; jq -e '.items|map(.id)|index("'"$rid"'")|not' <<<"$HTTP_BODY" >/dev/null || { echo "목록에 남의 예약"; return 1; }
  req GET /api/reservations "" "$a"; jq -e --arg id "$rid" '.items|map(.id)|index($id)!=null' <<<"$HTTP_BODY" >/dev/null || { echo "내 목록에 없음"; return 1; }
  : "$aid"
  echo "RV3 RV4 SV2(reservation) ok"
}

c3() {
  local g="콘서트"
  q() { curl -s -G "$BASE_URL/api/events" "$@"; }
  [ "$(q | jq '.items|length')" = 8 ] || return 1
  q --data-urlencode featured=true | jq -e '(.items|length)>=1 and ([.items[].featured]|all)' >/dev/null || { echo featured; return 1; }
  for s in OPEN SOON SOLDOUT; do q --data-urlencode "status=$s" | jq -e --arg s "$s" '(.items|length)>=1 and ([.items[].status]|all(.==$s))' >/dev/null || { echo "status=$s"; return 1; }; done
  [ "$(q --data-urlencode status=OPEN | jq '.items|length')" = 4 ] || { echo OPEN!=4; return 1; }
  q --data-urlencode "genre=$g" | jq -e --arg g "$g" '(.items|length)==3 and ([.items[].genre]|all(.==$g))' >/dev/null || { echo genre; return 1; }
  q --data-urlencode "genre=$g" --data-urlencode status=OPEN | jq -e '(.items|length)==2 and ([.items[].status]|all(.=="OPEN"))' >/dev/null || { echo "genre+status"; return 1; }
  [ "$(q --data-urlencode genre=없는장르 | jq '.items|length')" = 0 ] || { echo "없는 장르"; return 1; }
  echo "C3 ok"
}

c4() {
  req GET "/api/events?status=OPEN"; local ev; ev="$(jq -r '.items[0].id' <<<"$HTTP_BODY")"
  req GET "/api/events/$ev"; local show; show="$(jq -r '.shows[0].id' <<<"$HTTP_BODY")"
  local z tot=0 n left
  for z in A B C 2F; do
    req GET "/api/shows/$show/seats?zone=$z"; expect "zone=$z" 200 || return 1
    jq -e --arg z "$z" '.zone==$z and (.rows|length)>0 and ([.rows[]|(.name|type=="string") and (.grade|IN("VIP","R","S")) and (.seats|length>0)]|all) and ([.rows[].seats[]|(.no|type=="number") and (.seatId|type=="string") and (.state|IN("AVAILABLE","HELD","SOLD"))]|all) and (.zones|map(.id)==["A","B","C","2F"])' <<<"$HTTP_BODY" >/dev/null || { echo "zone=$z 형식"; return 1; }
    n="$(jq '[.rows[].seats|length]|add' <<<"$HTTP_BODY")"
    left="$(jq --arg z "$z" '[.zones[]|select(.id==$z)|.left]|first' <<<"$HTTP_BODY")"
    [ "$(jq '[.rows[].seats[]|select(.state=="AVAILABLE")]|length' <<<"$HTTP_BODY")" = "$left" ] || { echo "zone=$z left 불일치"; return 1; }
    [ "$z" = 2F ] && { jq -e '[.rows[].grade]|unique==["S"]' <<<"$HTTP_BODY" >/dev/null || { echo "2F는 S석만"; return 1; }; }
    tot=$((tot + n))
  done
  [ "$tot" = 1000 ] || { echo "구역 합 $tot != 1000"; return 1; }
  echo "C4 ok (구역 합 1000석, left=AVAILABLE 수)"
}

sv3() {
  new_user; req GET /api/events; req GET /api/users/me "" "$TOKEN"; req GET /api/reservations "" "$TOKEN"; sleep 1
  local s
  for s in event-catalog user reservation; do
    kc -n seatline logs "deploy/$s" -c "$s" --tail=200 | jq -c 'select(.msg=="http request")' | tail -3 \
      | jq -se --arg s "$s" 'length>0 and all(.[]; (.service==$s) and (.ts|test("\\+09:00$")) and (.level|type=="string") and (.trace_id|test("^[0-9a-f]{32}$")))' >/dev/null \
      || { echo "$s: 접근 로그의 trace_id가 비었거나 필드 누락"; return 1; }
    echo "$s ok"
  done
  echo "SV3 trace_id ok"
}

check AU2-gw "가입 검증 경계값(이메일·비밀번호 7/8/72/73·이름 0/1/20/21)" au2
check SV2-gw "오류 형식·코드(user, event-catalog, reservation)" errors
check RV3-gw "ACTIVE_HOLD_EXISTS·TOO_MANY_SEATS·SEAT_NOT_AVAILABLE(Gateway)" reserve
check C3-gw "Gateway 필터 genre·featured·status" c3
check C4-gw "Gateway 구역·행·등급·상태, 구역 합 1000" c4
check SV3-gw "접근 로그 trace_id 32자 hex, ts +09:00" sv3
verify_done sync-api
