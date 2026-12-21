#!/usr/bin/env bash
# SV1 SV3 SV4 SV5 CF1 CF2 CF3: 배포된 서비스 공통 검증
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
require_cluster
verify_init services
read -r -a deployed <<<"$(kc -n seatline get deploy -l app.kubernetes.io/part-of=seatline -o jsonpath='{.items[*].metadata.labels.app}')"

# 파드 안 앱 포트(사이드카 컨테이너에서 localhost:8080)로 직접 호출
has_svc() { local x; for x in "${deployed[@]}"; do [ "$x" = "$1" ] && return 0; done; return 1; }
inpod() { kc -n seatline exec "deploy/$1" -c istio-proxy -- curl -s -o /dev/null -w '%{http_code}' "localhost:8080$2"; }

sv1() {
  local s
  for s in "${deployed[@]}"; do
    for p in /healthz /readyz /metrics; do
      c="$(inpod "$s" "$p")"; echo "$s $p $c"; [ "$c" = 200 ] || return 1
    done
  done
  # readyz 는 의존 장애 시 503: Redis를 잠깐 멈추고 event-catalog readyz 확인
  if has_svc event-catalog; then
    kc -n data scale statefulset/redis --replicas=0 >/dev/null
    kc -n data wait --for=delete pod/redis-0 --timeout=60s >/dev/null 2>&1 || true
    local c="" i
    for i in $(seq 1 15); do c="$(inpod event-catalog /readyz)"; [ "$c" = 503 ] && break; sleep 1; done
    kc -n data scale statefulset/redis --replicas=1 >/dev/null
    kc -n data rollout status statefulset/redis --timeout=120s >/dev/null
    echo "event-catalog /readyz (redis 중지) $c"
    [ "$c" = 503 ] || return 1
    for i in $(seq 1 30); do c="$(inpod event-catalog /readyz)"; [ "$c" = 200 ] && break; sleep 1; done
    echo "event-catalog /readyz (redis 복구) $c"; [ "$c" = 200 ] || return 1
  fi
  echo "SV1 ok"
}

sv3() {
  local s line bad=0
  new_user >/dev/null; req GET /api/events; req GET /api/users/me "" "$TOKEN"   # 로그를 만들기 위한 요청
  curl -s -o /dev/null "$BASE_URL/"   # web 접근 로그를 남긴다(재시작 직후에는 로그가 없을 수 있음)
  for s in "${deployed[@]}"; do
    line="$(kc -n seatline logs "deploy/$s" -c "$s" --tail=50 | grep '"http request"\|"msg"' | tail -1)"
    echo "$s: ${line:0:220}"
    jq -e '(.ts|test("\\+09:00$")) and (.level|type=="string") and (.service|type=="string") and has("trace_id") and (.msg|type=="string")' \
      <<<"$line" >/dev/null || { echo "$s 로그 필드 누락"; bad=1; }
  done
  [ "$bad" = 0 ] && echo "SV3 ok"
}

sv4() {
  local d; new_user >/dev/null
  echo "login expiresAt: $(jq -r .expiresAt <<<"$HTTP_BODY")"; jq -e '.expiresAt|test("\\+09:00$")' <<<"$HTTP_BODY" >/dev/null || return 1
  req GET /api/events; jq -e '[.items[].openAt|test("\\+09:00$")]|all' <<<"$HTTP_BODY" >/dev/null || { echo "events openAt"; return 1; }
  d="$(jq -r '.items[0].id' <<<"$HTTP_BODY")"
  req GET "/api/events/$d"; jq -e '([.shows[].startsAt|test("\\+09:00$")]|all) and (.openAt|test("\\+09:00$"))' <<<"$HTTP_BODY" >/dev/null || return 1
  if has_svc reservation; then
    req GET /api/reservations "" "$TOKEN"; expect "내 예매" 200
  fi
  echo "SV4 ok (응답 시각 모두 +09:00)"
}

sv5() {
  local s img user size base
  for s in "${deployed[@]}"; do
    img="localhost:5001/$s:$(last_tag "$s")"
    docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
    user="$(docker image inspect "$img" --format '{{.Config.User}}')"
    size="$(docker image inspect "$img" --format '{{.Size}}' | awk '{ printf "%.0fMB", $1/1e6 }')"
    base="$(grep -m1 -E '^FROM .* AS|^FROM ' "$(svc_dir "$s")/Dockerfile" | tail -1)"
    base="$(grep -E '^FROM ' "$(svc_dir "$s")/Dockerfile" | tail -1 | awk '{print $2}')"
    echo "$s 이미지 $size, user=$user, base=$base"
    case "$base" in *distroless*|*slim*) ;; *) echo "$s 베이스가 distroless/slim 아님"; return 1 ;; esac
    case "$user" in ""|root|0|0:0) echo "$s root로 실행"; return 1 ;; esac
    # 실제 파드도 root 아님
    [ "$(kc -n seatline get deploy "$s" -o jsonpath='{.spec.template.spec.securityContext.runAsNonRoot}')" = true ] || { echo "$s runAsNonRoot 아님"; return 1; }
  done
  echo "SV5 ok"
}

cf1() { "$REPO_ROOT/scripts/verify/manifests.sh"; }

cf2() { # 필수 환경변수 없이 시작하면 즉시 종료하고 이름을 로그로
  local s out
  for s in "${deployed[@]}"; do
    case "$(svc_kind "$s")" in
      go) out="$(docker run --rm "localhost:5001/$s:$(last_tag "$s")" 2>&1 || true)" ;;
      node) out="$(docker run --rm "localhost:5001/$s:$(last_tag "$s")" 2>&1 || true)" ;;
      *) continue ;;
    esac
    echo "$s: ${out:0:300}"
    grep -q 'DATABASE_URL\|SERVICE_NAME\|필수 환경변수' <<<"$out" || { echo "$s 누락 이름이 로그에 없음"; return 1; }
  done
  echo "CF2 ok"
}

cf3() {
  has_svc reservation || { echo "reservation 없음"; return 1; }
  local v
  envof() { kc -n seatline get deploy reservation -o json | jq -r '.spec.template.spec.containers[0].env[] | select(.name=="HOLD_TTL") | .value'; }
  echo "현재 HOLD_TTL=$(envof)"
  OVERRIDES=test SVC=reservation "$REPO_ROOT/scripts/deploy.sh" >/dev/null
  v="$(envof)"; echo "OVERRIDES=test 후 HOLD_TTL=$v"; [ "$v" = 30s ] || return 1
  SVC=reservation "$REPO_ROOT/scripts/deploy.sh" >/dev/null
  v="$(envof)"; echo "원복 후 HOLD_TTL=$v"; [ "$v" = 5m ] || return 1
  echo "CF3 ok"
}

check SV1 "healthz·readyz·metrics 200, 의존 장애 시 readyz 503" sv1
check SV3 "로그 JSON 필드 ts(+09:00)·level·service·trace_id·msg" sv3
check SV4 "응답 시각 +09:00" sv4
check SV5 "이미지 distroless/slim, root 아님, 크기 기록" sv5
check CF1 "requests·limits·probe 3종·annotation" cf1
check CF2 "필수 환경변수 누락 시 이름 로그 후 종료" cf2
check CF3 "make deploy OVERRIDES=test / 원복" cf3
verify_done services
