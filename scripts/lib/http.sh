#!/usr/bin/env bash
# HTTP 도우미(검증 스크립트용). BASE_URL 기준.
#   req METHOD PATH [JSON] [TOKEN] → 전역 HTTP_STATUS, HTTP_BODY
#   new_user → 전역 USER_EMAIL, USER_PASSWORD, USER_ID, TOKEN (실행마다 새 계정)
# 전역 변수는 이 파일을 source한 스크립트가 쓴다.
# shellcheck disable=SC2034
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

HTTP_STATUS=""; HTTP_BODY=""
req() {
  local method="$1" path="$2" body="${3:-}" token="${4:-}" out args=()
  out="$(mktemp)"
  args=(-s -o "$out" -w '%{http_code}' -X "$method" "$BASE_URL$path" -H 'Content-Type: application/json')
  [ -n "$token" ] && args+=(-H "Authorization: Bearer $token")
  [ -n "$body" ] && args+=(--data "$body")
  HTTP_STATUS="$(curl "${args[@]}" "${EXTRA_CURL_ARGS[@]}")" || HTTP_STATUS=000
  HTTP_BODY="$(cat "$out")"; rm -f "$out"
}
EXTRA_CURL_ARGS=()

# expect <설명> <기대 status> : 틀리면 메시지 출력 후 1
expect() {
  if [ "$HTTP_STATUS" != "$2" ]; then echo "기대 $2 실제 $HTTP_STATUS: $1 — ${HTTP_BODY:0:200}"; return 1; fi
  echo "ok $HTTP_STATUS $1"
}

new_user() {
  local n; n="$(date +%s)$RANDOM"
  USER_EMAIL="e2e+$n@example.com"; USER_PASSWORD="pw-$n-Seatline"
  req POST /api/users "$(jq -nc --arg e "$USER_EMAIL" --arg p "$USER_PASSWORD" '{email:$e,password:$p,name:"검증"}')"
  [ "$HTTP_STATUS" = 201 ] || { echo "가입 실패 $HTTP_STATUS $HTTP_BODY"; return 1; }
  USER_ID="$(jq -r .id <<<"$HTTP_BODY")"
  req POST /api/auth/login "$(jq -nc --arg e "$USER_EMAIL" --arg p "$USER_PASSWORD" '{email:$e,password:$p}')"
  [ "$HTTP_STATUS" = 200 ] || { echo "로그인 실패 $HTTP_STATUS"; return 1; }
  TOKEN="$(jq -r .accessToken <<<"$HTTP_BODY")"
}

# 검증 스크립트 공통 틀: check <ID> <설명> <함수>
verify_init() {
  # shellcheck source=scripts/lib/result.sh
  . "$REPO_ROOT/scripts/lib/result.sh"
  RUN="$ARTIFACTS/verify/$1-$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
  mkdir -p "$RUN"
  FAILS=()
}
# 함수를 if 안에서 부르면 set -e 가 꺼져 중간 단계 실패가 묻힌다. 하위 셸에서 set -e 를 켠 채(조건문 밖) 실행한다.
check() {
  local id="$1" desc="$2" fn="$3" out="$RUN/$1.log" rc
  set +e
  ( set -e; "$fn" ) >"$out" 2>&1
  rc=$?
  set -e
  if [ "$rc" = 0 ]; then record "$id" PASS "$desc" "${out#"$REPO_ROOT"/}"
  else record "$id" FAIL "$desc: $(tail -1 "$out")" "${out#"$REPO_ROOT"/}"; FAILS+=("$id"); fi
}
verify_done() {
  echo "근거: ${RUN#"$REPO_ROOT"/}"
  [ "${#FAILS[@]}" -eq 0 ] || die "$1 실패: ${FAILS[*]}"
  ok "$1 검증 통과"
}

# mesh_curl <serviceAccount> <URL> [curl 인자...]: seatline ns에 sidecar가 붙은 임시 파드를 만들어
# 메시 안(mTLS, 해당 SA 신원)에서 호출한다. HTTP 상태 코드를 출력. SA가 없으면 만든다.
mesh_curl() {
  local sa="$1" url="$2"; shift 2
  kc -n seatline get sa "$sa" >/dev/null 2>&1 || kc -n seatline create sa "$sa" >/dev/null
  local name="mesh-probe-$RANDOM" args
  # "-X" 같은 인자를 jq 옵션으로 읽지 않게 표준 입력으로 배열을 만든다
  args="$( { [ "$#" -gt 0 ] && printf '%s\n' "$@"; printf '%s\n' -s -m 10 -o /dev/null -w '%{http_code}' "$url"; } | jq -R . | jq -sc .)"
  kc -n seatline run "$name" --rm -i --restart=Never --quiet --image=curlimages/curl:8.11.1 \
    --overrides="$(jq -nc --arg sa "$sa" --argjson a "$args" '{spec:{serviceAccountName:$sa,
      securityContext:{runAsNonRoot:true,runAsUser:100},
      containers:[{name:"c",image:"curlimages/curl:8.11.1",command:["curl"],args:$a}]},
      metadata:{annotations:{"sidecar.istio.io/inject":"true"}}}')" 2>/dev/null | tr -dc '0-9' | tail -c 3
}

# admit_token <showId> → ADMISSION_TOKEN (대기열 진입 후 ADMITTED가 될 때까지 폴링, TOKEN 필요)
admit_token() {
  local show="$1" i
  ADMISSION_TOKEN=""
  req POST "/api/queue/$show/enter" "" "$TOKEN"
  { [ "$HTTP_STATUS" = 200 ] || [ "$HTTP_STATUS" = 409 ]; } || { echo "대기열 진입 실패 $HTTP_STATUS $HTTP_BODY"; return 1; }
  for i in $(seq 1 60); do
    req GET "/api/queue/$show/status" "" "$TOKEN"
    if [ "$HTTP_STATUS" = 200 ] && [ "$(jq -r .state <<<"$HTTP_BODY")" = ADMITTED ]; then
      ADMISSION_TOKEN="$(jq -r .admissionToken <<<"$HTTP_BODY")"; return 0
    fi
    sleep 1
  done
  echo "입장 허용 안 됨 $HTTP_STATUS $HTTP_BODY"; return 1
}

# ---- 예매·결제 흐름 ------------------------------------------------
# hold_seats <좌석 수> [show 인덱스] → RES_ID, RES_AMOUNT, SHOW_ID (TOKEN 필요)
hold_seats() {
  local n="${1:-1}" idx="${2:-0}" ev z seats
  ev="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')"
  SHOW_ID="$(curl -s "$BASE_URL/api/events/$ev" | jq -r ".shows[$idx].id")"
  for z in 2F C B A; do
    seats="$(curl -s "$BASE_URL/api/shows/$SHOW_ID/seats?zone=$z" | jq -c --argjson n "$n" '[.rows[].seats[]|select(.state=="AVAILABLE")|.seatId] | .[length-$n:]')"
    [ "$(jq length <<<"$seats")" = "$n" ] && break
  done
  admit_token "$SHOW_ID" || return 1
  EXTRA_CURL_ARGS=(-H "X-Admission-Token: $ADMISSION_TOKEN")
  req POST /api/reservations "$(jq -nc --arg s "$SHOW_ID" --argjson ids "$seats" '{showId:$s,seatIds:$ids}')" "$TOKEN"
  EXTRA_CURL_ARGS=()
  [ "$HTTP_STATUS" = 201 ] || { echo "예약 실패 $HTTP_STATUS $HTTP_BODY"; return 1; }
  RES_ID="$(jq -r .id <<<"$HTTP_BODY")"; RES_AMOUNT="$(jq -r .amount <<<"$HTTP_BODY")"
}

# start_payment → PAY_ID, CHECKOUT_URL (RESERVATION_NOT_READY면 1초 간격 재시도)
start_payment() {
  local i
  for i in $(seq 1 10); do
    req POST /api/payments "$(jq -nc --arg r "$RES_ID" '{reservationId:$r,method:"card"}')" "$TOKEN"
    [ "$HTTP_STATUS" = 409 ] && [ "$(jq -r .error.code <<<"$HTTP_BODY")" = RESERVATION_NOT_READY ] && { sleep 1; continue; }
    break
  done
  [ "$HTTP_STATUS" = 201 ] || { echo "결제 시작 실패 $HTTP_STATUS $HTTP_BODY"; return 1; }
  PAY_ID="$(jq -r .paymentId <<<"$HTTP_BODY")"; CHECKOUT_URL="$(jq -r .checkoutUrl <<<"$HTTP_BODY")"
}

# pg_authorize <approve|declined|limit|cancel> → PG_LOCATION (303 Location), PG_TOKEN
pg_authorize() {
  PG_LOCATION="$(curl -s -o /dev/null -w '%{redirect_url}' -X POST "$BASE_URL$CHECKOUT_URL/authorize" --data "outcome=$1")"
  PG_TOKEN="$(sed -n 's/.*[?&]pgToken=\([^&]*\).*/\1/p' <<<"$PG_LOCATION")"
}

# wait_reservation <status> [초] : 예약 상태가 될 때까지
wait_reservation() {
  local want="$1" t="${2:-20}" i st=""
  for i in $(seq 1 $((t * 2))); do
    st="$(curl -s "$BASE_URL/api/reservations/$RES_ID" -H "Authorization: Bearer $TOKEN" | jq -r .status)"
    [ "$st" = "$want" ] && return 0
    sleep 0.5
  done
  echo "예약 상태 $st (기대 $want)"; return 1
}
