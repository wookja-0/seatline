#!/usr/bin/env bash
# I3 SEC5 N10: 서비스 간 권한(메시 안 다른 파드에서 /internal/*, mock-pg /v1/*) — 허용 SA만 통과
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init istio

probe() { # 설명 SA URL 기대코드 [curl 인자]
  local desc="$1" sa="$2" url="$3" want="$4"; shift 4
  local got; got="$(mesh_curl "$sa" "$url" "$@")"
  echo "$got $desc (sa=$sa)"; [ "$got" = "$want" ]
}

i3() {
  local u; u="$(kc -n data exec postgres-0 -- psql -U postgres -d user_db -tAc 'select id from users limit 1')"
  probe "user /internal/users ← notification" notification "http://user.seatline:8080/internal/users/$u" 200 &&
  probe "user /internal/users ← 다른 SA" mesh-probe "http://user.seatline:8080/internal/users/$u" 403 &&
  probe "user /api/users/me 경로는 제한 없음(토큰 없어 401)" mesh-probe "http://user.seatline:8080/api/users/me" 401 &&
  probe "event-catalog /internal ← reservation" reservation "http://event-catalog.seatline:8080/internal/shows/0193f000-0000-7000-8000-000000000000" 404 &&
  probe "event-catalog /internal ← 다른 SA" mesh-probe "http://event-catalog.seatline:8080/internal/shows/0193f000-0000-7000-8000-000000000000" 403 &&
  probe "mock-pg /v1 ← payment" payment "http://mock-pg.seatline:8080/v1/payments/0193f000-0000-7000-8000-000000000000" 404 &&
  probe "mock-pg /pg ← 메시 안 다른 SA(게이트웨이만 허용)" mesh-probe "http://mock-pg.seatline:8080/pg/checkout/x" 403 &&
  { req GET /pg/checkout/0193f000-0000-7000-8000-000000000000; echo "$HTTP_STATUS 게이트웨이 → /pg/checkout(없는 세션 안내)"; [ "$HTTP_STATUS" = 404 ]; }
}

sec5() {
  probe "mock-pg /v1/payments/confirm ← 다른 SA" mesh-probe "http://mock-pg.seatline:8080/v1/payments/confirm" 403 -X POST -H 'Content-Type: application/json' -H 'Idempotency-Key: x' -d '{}' &&
  probe "mock-pg /v1/sessions ← reservation SA" reservation "http://mock-pg.seatline:8080/v1/sessions" 403 -X POST -d '{}' &&
  probe "user /internal ← analytics SA" analytics "http://user.seatline:8080/internal/users/x" 403
  # queue /internal(reservation SA만 허용)은 여기서 확인하지 않는다. 같은 방식으로 probe를 추가할 수 있다
}

n10() { probe "다른 서비스(payment)에서 /internal/users/*" payment "http://user.seatline:8080/internal/users/x" 403; }

check I3 "내부 경로 권한: 허용 SA만 통과, 그 밖 403" i3
check SEC5 "메시 안 다른 파드에서 /internal/*, mock-pg /v1/* 403" sec5
check N10 "notification 외 서비스에서 /internal/users/* 403" n10
verify_done istio
