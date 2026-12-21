#!/usr/bin/env bash
# make doctor: .host/host.env 기준 점검 + 분기표 자동 조치(docs/local-setup.md). 문제가 남으면 고칠 명령을 출력하고 실패.
set -euo pipefail
"$(cd "$(dirname "$0")" && pwd)/detect.sh" --quiet
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/common.sh"

problems=()
problem() { problems+=("$1"); printf '%s\n' "${c_red}NG${c_off}   $1"; }

target_mib=$((RUNTIME_MEM_TARGET_GIB * 1024))
mem_low() { awk -v a="$RUNTIME_MEM_GIB" -v t="$RUNTIME_MEM_TARGET_GIB" 'BEGIN { exit !(a < t - 0.5) }'; }

log "호스트: HOST_OS=$HOST_OS ARCH=$ARCH HOST_MEM_GIB=$HOST_MEM_GIB MEM_PROFILE=$MEM_PROFILE HTTP_PORT=$HTTP_PORT"

case "$HOST_OS" in
  windows-native) die "Windows 네이티브 셸(U4): WSL Ubuntu 터미널에서 다시 실행" ;;
  unsupported) die "지원하지 않는 OS($(uname -s))" ;;
esac

# --- bash 5 -------------------------------------------------------------
if [ "${BASH_VERSINFO[0]}" -ge 5 ]; then ok "bash $BASH_VERSION"; else problem "bash 5 필요(현재 $BASH_VERSION): brew install bash, PATH 앞에 brew 경로"; fi

# --- 런타임 ---------------------------------------------------------------
case "$HOST_OS" in
  macos)
    if [ "$RUNTIME" != "orbstack" ]; then
      if have orb && grep -qx orbstack <<<"$(docker context ls --format '{{.Name}}' 2>/dev/null)"; then
        log "자동 조치: docker context use orbstack"
        docker context use orbstack >/dev/null
        "$REPO_ROOT/scripts/host/detect.sh" --quiet; . "$REPO_ROOT/.host/host.env"
      fi
    fi
    if [ "$RUNTIME" = "orbstack" ]; then ok "runtime orbstack (context $DOCKER_CONTEXT)"
    else problem "OrbStack 없음/꺼짐(U1): brew install --cask orbstack 후 앱 실행"; fi
    if [ "$RUNTIME" = "orbstack" ] && mem_low; then
      if cluster_exists; then
        problem "OrbStack 메모리 ${RUNTIME_MEM_GIB}GiB < 목표 ${RUNTIME_MEM_TARGET_GIB}GiB. make cluster-down 뒤 make doctor 다시"
      else
        log "자동 조치: orb config set memory_mib $target_mib && orb stop && orb start"
        orb config set memory_mib "$target_mib"
        orb stop && orb start
        "$REPO_ROOT/scripts/host/detect.sh" --quiet; . "$REPO_ROOT/.host/host.env"
      fi
    fi
    ;;
  wsl2)
    if [ "$REPO_ON_MNT" = "no" ]; then ok "레포가 WSL 홈 아래"; else problem "레포가 /mnt/ 아래(U3): WSL 홈(~/)에 다시 clone"; fi
    if [ "$RUNTIME" = "docker-desktop" ]; then ok "runtime docker-desktop"; else problem "Docker Desktop 연결 안 됨(U2): Docker Desktop 실행, WSL integration 켜기"; fi
    ;;
  linux)
    case "$RUNTIME" in docker-engine) ok "runtime docker-engine" ;; *) problem "Docker Engine이 응답하지 않음(RUNTIME=$RUNTIME)" ;; esac
    ;;
esac

if [ "$RUNTIME" != "none" ] && [ "$RUNTIME" != "not-running" ]; then
  if mem_low; then
    [ "$HOST_OS" = "wsl2" ] && problem "WSL 메모리 ${RUNTIME_MEM_GIB}GiB < 목표 $((RUNTIME_MEM_TARGET_GIB))GiB(U5): .wslconfig memory=${RUNTIME_MEM_TARGET_GIB}GB, wsl --shutdown"
    [ "$HOST_OS" = "linux" ] && warn "메모리 ${RUNTIME_MEM_GIB}GiB < 목표 ${RUNTIME_MEM_TARGET_GIB}GiB"
  else
    ok "런타임 메모리 ${RUNTIME_MEM_GIB}GiB (목표 ${RUNTIME_MEM_TARGET_GIB}GiB)"
  fi
fi

# --- 내장 Kubernetes ----------------------------------------------------------
if [ "$BUILTIN_K8S" = "off" ]; then ok "내장 Kubernetes 꺼짐"
else warn "내장 Kubernetes 켜짐($BUILTIN_K8S, U6): 메모리 낭비. 설정에서 끄기. 클러스터는 k3d-seatline만 쓴다"; fi

# --- 도구 -----------------------------------------------------------------
missing=()
ver() { "$@" 2>/dev/null | head -1 || true; }
check_tool() { # name versionCmd...
  local n="$1"; shift
  if have "$n"; then printf 'ok   %-14s %s\n' "$n" "$(ver "$@")"; else missing+=("$n"); printf '%s\n' "${c_red}NG${c_off}   $n 없음"; fi
}
check_tool k3d k3d version
check_tool kubectl kubectl version --client
check_tool helm helm version --short
check_tool istioctl istioctl version --remote=false
check_tool k6 k6 version
check_tool tilt tilt version
check_tool go go version
check_tool node node -v
check_tool python3.12 python3.12 -V
check_tool uv uv --version
check_tool jq jq --version
check_tool gitleaks gitleaks version
check_tool shellcheck shellcheck --version
check_tool golangci-lint golangci-lint --version
check_tool docker docker --version
check_tool git git --version
if [ "${#missing[@]}" -gt 0 ]; then
  pkgs="${missing[*]}"; pkgs="${pkgs//python3.12/python@3.12}"
  problem "도구 없음: brew install $pkgs"
fi

# --- kube context(레포 kubeconfig) ---------------------------------------------
if cluster_exists; then
  if [ -s "$KUBECONFIG" ] && [ "$(kubectl --kubeconfig "$KUBECONFIG" config current-context 2>/dev/null)" = "$KCTX" ]; then
    ok "kube context $KCTX ($KUBECONFIG)"
  else
    problem "kubeconfig가 $KCTX 를 가리키지 않음: make cluster-up (kubeconfig를 다시 씀)"
  fi
else
  ok "k3d 클러스터 seatline 아직 없음(make cluster-up)"
fi

# --- inotify(런타임 VM 커널) -------------------------------------------------------
if [ "$RUNTIME" != "none" ] && [ "$RUNTIME" != "not-running" ]; then
  vals="$(docker run --rm --privileged alpine:3.21 sh -c \
    'sysctl -w fs.inotify.max_user_instances=512 fs.inotify.max_user_watches=524288 >/dev/null; sysctl -n fs.inotify.max_user_instances fs.inotify.max_user_watches' 2>/dev/null | tr '\n' ' ')"
  read -r inst watches <<<"$vals"
  if [ "${inst:-0}" -ge 512 ] && [ "${watches:-0}" -ge 524288 ]; then ok "inotify instances=$inst watches=$watches"
  else problem "inotify 한도 낮음(instances=${inst:-?} watches=${watches:-?})"; fi
fi

# --- 포트 ------------------------------------------------------------------
ok "HTTP_PORT=$HTTP_PORT (BASE_URL $BASE_URL)"
ok "MEM_PROFILE=$MEM_PROFILE (기기 메모리 ${HOST_MEM_GIB}GiB 기준)"

if [ "${#problems[@]}" -gt 0 ]; then
  die "doctor: 문제 ${#problems[@]}건 — ${problems[0]}"
fi
log "doctor 통과"
