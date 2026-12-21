#!/usr/bin/env bash
# make ui-up / ui-down: lite에서 Kiali·kafka-ui replicas 1/0. standard는 항상 켜 두므로 아무 일도 안 한다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
require_cluster
if [ "$MEM_PROFILE" != "lite" ]; then ok "MEM_PROFILE=$MEM_PROFILE: Kiali·kafka-ui는 항상 켜져 있음"; exit 0; fi
case "${1:-}" in
  up) n=1 ;; down) n=0 ;; *) die "사용: ui.sh up|down" ;;
esac
log "Kiali(istio-system), kafka-ui(kafka) replicas=$n"
kc -n istio-system scale deploy/kiali --replicas="$n" >/dev/null
kc -n kafka scale deploy/kafka-ui --replicas="$n" >/dev/null
if [ "$n" = 1 ]; then
  kc -n istio-system rollout status deploy/kiali --timeout=180s >/dev/null
  kc -n kafka rollout status deploy/kafka-ui --timeout=240s >/dev/null
fi
ok "ui-${1}: kiali=$n kafka-ui=$n"
