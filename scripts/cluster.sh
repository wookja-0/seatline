#!/usr/bin/env bash
# make cluster-up / cluster-down
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"

up() {
  "$REPO_ROOT/scripts/host/doctor.sh"
  . "$REPO_ROOT/.host/host.env"   # doctor가 다시 판별했을 수 있음
  log "inotify 한도 설정(런타임 VM)"
  docker run --rm --privileged alpine:3.21 sh -c \
    'sysctl -w fs.inotify.max_user_instances=512 fs.inotify.max_user_watches=524288' >/dev/null
  if cluster_exists; then
    ok "k3d 클러스터 seatline 이미 있음"
    k3d cluster start seatline >/dev/null 2>&1 || true
  else
    local agents=()
    [ "$MEM_PROFILE" = "lite" ] && agents=(--agents 0)
    log "클러스터 생성: k3d cluster create seatline (port ${HTTP_PORT}:80, profile $MEM_PROFILE)"
    k3d cluster create --config "$REPO_ROOT/deploy/k3d/cluster.yaml" \
      --port "${HTTP_PORT}:80@loadbalancer" "${agents[@]}" --wait
  fi
  mkdir -p "$REPO_ROOT/.host"
  k3d kubeconfig get seatline > "$KUBECONFIG.tmp" && mv "$KUBECONFIG.tmp" "$KUBECONFIG"
  chmod 600 "$KUBECONFIG"
  local i
  for i in $(seq 1 60); do kc get --raw /readyz >/dev/null 2>&1 && break; sleep 2; done
  require_cluster
  kc wait --for=condition=Ready nodes --all --timeout=120s >/dev/null
  ok "cluster-up: $(kc get nodes --no-headers | wc -l | tr -d ' ')개 노드 Ready, KUBECONFIG=$KUBECONFIG"
}

down() {
  if cluster_exists; then
    log "클러스터 삭제: k3d cluster delete seatline"
    k3d cluster delete seatline
  else
    ok "클러스터 없음"
  fi
  rm -f "$KUBECONFIG"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) die "사용: cluster.sh up|down" ;;
esac
