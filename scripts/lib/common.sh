#!/usr/bin/env bash
# 공통 함수. 모든 스크립트가 맨 위에서 source 한다.
#   source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/common.sh"
# - REPO_ROOT, .host/host.env 값(HOST_OS, MEM_PROFILE, HTTP_PORT ...), BASE_URL
# - KUBECONFIG는 레포 안 .host/kubeconfig 만 쓴다(사용자 ~/.kube/config 를 건드리지 않는다)
# shellcheck disable=SC2034

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export REPO_ROOT

# 명령줄·환경변수로 덮어쓴 값 우선(make deploy MEM_PROFILE=standard)
_ovr_mem_profile="${MEM_PROFILE:-}"
_ovr_http_port="${HTTP_PORT:-}"
if [ ! -f "$REPO_ROOT/.host/host.env" ]; then
  "$REPO_ROOT/scripts/host/detect.sh" --quiet
fi
set -a
# shellcheck source=/dev/null
. "$REPO_ROOT/.host/host.env"
set +a

MEM_PROFILE="${_ovr_mem_profile:-$MEM_PROFILE}"
HTTP_PORT="${_ovr_http_port:-${HTTP_PORT:-80}}"
if [ "$HTTP_PORT" = "80" ]; then BASE_URL="${BASE_URL:-http://localhost}"; else BASE_URL="${BASE_URL:-http://localhost:$HTTP_PORT}"; fi
export BASE_URL MEM_PROFILE HTTP_PORT

CLUSTER_NAME="seatline"
KCTX="k3d-seatline"
export KUBECONFIG="$REPO_ROOT/.host/kubeconfig"
ARTIFACTS="$REPO_ROOT/artifacts"
SECRETS_DIR="$REPO_ROOT/.secrets"

# kubectl은 항상 이 함수로 부른다(레포 kubeconfig + context 고정).
kc() { kubectl --kubeconfig "$KUBECONFIG" --context "$KCTX" "$@"; }
hm() { helm --kubeconfig "$KUBECONFIG" --kube-context "$KCTX" "$@"; }

c_red=$'\033[31m'; c_grn=$'\033[32m'; c_ylw=$'\033[33m'; c_off=$'\033[0m'
[ -t 1 ] || { c_red=""; c_grn=""; c_ylw=""; c_off=""; }
log()  { printf '%s\n' "==> $*"; }
ok()   { printf '%s\n' "${c_grn}ok${c_off}   $*"; }
warn() { printf '%s\n' "${c_ylw}warn${c_off} $*" >&2; }
# 실패: 마지막 줄에 원인 한 줄(docs/operations.md)
die()  { printf '%s\n' "${c_red}FAIL${c_off} $*" >&2; exit 1; }

have() { command -v "$1" >/dev/null 2>&1; }

# KST RFC3339 (KST는 고정 오프셋)
now_kst() { TZ=Asia/Seoul date +%Y-%m-%dT%H:%M:%S+09:00; }

cluster_exists() { have k3d && k3d cluster list -o json 2>/dev/null | jq -e '.[] | select(.name=="seatline")' >/dev/null; }

# 클러스터 API가 응답하는지(레포 kubeconfig 기준)
require_cluster() {
  [ -s "$KUBECONFIG" ] || die "kubeconfig 없음($KUBECONFIG). make cluster-up 먼저"
  kc get --raw /readyz >/dev/null 2>&1 || die "클러스터(k3d-seatline) 응답 없음. make cluster-up"
}

# 리소스가 생길 때까지 기다린 뒤 kubectl wait (wait는 없는 리소스에 바로 실패하므로)
wait_exists() { # ns kind/name timeoutSec
  local ns="$1" res="$2" t="${3:-180}" i=0
  until kc -n "$ns" get "$res" >/dev/null 2>&1; do
    i=$((i + 2)); [ "$i" -ge "$t" ] && die "$ns/$res 가 ${t}s 안에 생기지 않음"
    sleep 2
  done
}
