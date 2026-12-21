#!/usr/bin/env bash
# Mailpit 메일 확인 도구 (docs/notification.md "메일 확인 도구")
#   source scripts/lib/mailpit.sh
#   mailpit_clear | mailpit_wait <to> <M1..M4> [timeoutSec] | mailpit_count <to> <M*> | mailpit_body <id>
# 클러스터 밖에서 127.0.0.1:8025 로 부른다. 포트포워드가 없으면 직접 띄우고 셸이 끝날 때 정리한다.
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

MAILPIT_URL="${MAILPIT_URL:-http://127.0.0.1:8025}"
_MAILPIT_PF_PID=""

_mailpit_ensure() {
  curl -sf "$MAILPIT_URL/readyz" >/dev/null 2>&1 && return 0
  kc -n data port-forward svc/mailpit 8025:8025 >/dev/null 2>&1 &
  _MAILPIT_PF_PID=$!
  trap '_mailpit_cleanup' EXIT
  local i
  for i in $(seq 1 20); do
    curl -sf "$MAILPIT_URL/readyz" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  die "Mailpit 포트포워드 실패($MAILPIT_URL)"
}
_mailpit_cleanup() { [ -n "$_MAILPIT_PF_PID" ] && kill "$_MAILPIT_PF_PID" 2>/dev/null || true; }

mailpit_clear() { _mailpit_ensure; curl -sf -X DELETE "$MAILPIT_URL/api/v1/messages" >/dev/null; }

# 수신자로 검색한 메일 중 X-Seatline-Mail 헤더가 mailType 인 것의 ID 목록
_mailpit_ids() { # to mailType
  local to="$1" type="$2" id hdr
  _mailpit_ensure
  for id in $(curl -sfG "$MAILPIT_URL/api/v1/search" --data-urlencode "query=to:\"$to\"" | jq -r '.messages[]?.ID'); do
    hdr="$(curl -sf "$MAILPIT_URL/api/v1/message/$id/headers" | jq -r '."X-Seatline-Mail"[0]? // empty')"
    [ "$hdr" = "$type" ] && echo "$id"
  done
  return 0
}

mailpit_count() { _mailpit_ids "$1" "$2" | grep -c . || true; }

# 메일이 오면 ID를 출력하고 0, 시간 안에 안 오면 1
mailpit_wait() {
  local to="$1" type="$2" t="${3:-20}" i ids
  for i in $(seq 1 "$t"); do
    ids="$(_mailpit_ids "$to" "$type")"
    if [ -n "$ids" ]; then echo "$ids" | head -1; return 0; fi
    sleep 1
  done
  return 1
}

mailpit_body() { _mailpit_ensure; curl -sf "$MAILPIT_URL/api/v1/message/$1" | jq -r '.Text'; }
