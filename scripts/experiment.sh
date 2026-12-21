#!/usr/bin/env bash
# make experiment NAME=<file stem> / make experiment-revert NAME=<prefix>
#   NAME 예: i5-fault-pg-confirm, i6-timeout-retry, i7-circuit-breaker, i8-canary-catalog-10, i9-canary-web-0
#   원복은 접두어로: i5, i6, i7, i8, i9, i4 (실험 객체 삭제 + 추가 워크로드 삭제 + deploy/istio/ 다시 적용)
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
require_cluster
D="$REPO_ROOT/deploy/istio/experiments"
CHART="$REPO_ROOT/deploy/charts/service"
V="$REPO_ROOT/deploy/values"
mode="${1:?apply|revert}"; name="${NAME:?NAME= 이 필요함}"; id="${name%%-*}"

extra_release() { # release values-file version env...
  local rel="$1" vf="$2" ver="$3"; shift 3
  local svc="${rel%-*}" args=()
  for kv in "$@"; do args+=(--set "env.${kv%%=*}=${kv#*=}"); done
  hm upgrade --install "$rel" "$CHART" -n seatline -f "$V/$vf" --set version="$ver" --set migration.enabled=false \
    --set pdb.enabled=false --set replicas=1 --set image.tag="$(last_tag "$svc")" "${args[@]}" --wait --timeout 5m >/dev/null
}

apply() {
  local f="$D/$name.yaml"; [ -f "$f" ] || die "실험 매니페스트 없음: deploy/istio/experiments/$name.yaml"
  case "$id" in
    i6) log "mock-pg CONFIRM_FAIL_RATE=0.5 (재시도 관찰용)"
        kc -n seatline set env deploy/mock-pg CONFIRM_FAIL_RATE=0.5 >/dev/null
        kc -n seatline rollout status deploy/mock-pg --timeout=180s >/dev/null ;;
    i7) log "mock-pg-faulty 파드(CONFIRM_FAIL_RATE=1, 같은 Service 뒤)"
        extra_release mock-pg-faulty values-mock-pg.yaml faulty CONFIRM_FAIL_RATE=1 ;;
    i8) log "event-catalog v2(APP_VERSION=v2)"
        extra_release event-catalog-v2 values-event-catalog.yaml v2 APP_VERSION=v2 ;;
    i9) log "web v2(APP_VERSION=v2)"
        extra_release web-v2 values-web.yaml v2 APP_VERSION=v2 ;;
  esac
  log "적용: kubectl apply -f deploy/istio/experiments/$name.yaml"
  kc apply -f "$f" >/dev/null
  mkdir -p "$ARTIFACTS"; echo "$(now_kst) apply $name" >> "$ARTIFACTS/experiments.log"
  ok "experiment $name 적용 ($(now_kst))"
}

revert() {
  local f
  for f in "$D/$id"-*.yaml; do kc delete -f "$f" --ignore-not-found >/dev/null 2>&1 || true; done
  case "$id" in
    i6) kc -n seatline set env deploy/mock-pg CONFIRM_FAIL_RATE=0 >/dev/null
        kc -n seatline rollout status deploy/mock-pg --timeout=180s >/dev/null ;;
    i7) hm uninstall mock-pg-faulty -n seatline >/dev/null 2>&1 || true ;;
    i8) hm uninstall event-catalog-v2 -n seatline >/dev/null 2>&1 || true ;;
    i9) hm uninstall web-v2 -n seatline >/dev/null 2>&1 || true ;;
  esac
  log "기본 라우팅·정책 다시 적용: kubectl apply -f deploy/istio/"
  kc apply -f "$REPO_ROOT/deploy/istio/" >/dev/null
  mkdir -p "$ARTIFACTS"; echo "$(now_kst) revert $id" >> "$ARTIFACTS/experiments.log"
  ok "experiment $id 원복 ($(now_kst))"
}

case "$mode" in apply) apply ;; revert) revert ;; *) die "apply|revert" ;; esac
