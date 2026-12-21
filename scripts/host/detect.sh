#!/usr/bin/env bash
# 호스트 판별. 결과를 .host/host.env 와 .host/host.json 에 쓴다.
# brew bash가 깔리기 전에도 돌아야 하므로 bash 3.2 호환으로 쓴다(연관 배열·${var,,} 금지).
# 사용: scripts/host/detect.sh [--quiet]
set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT_DIR="$REPO_ROOT/.host"
mkdir -p "$OUT_DIR"

have() { command -v "$1" >/dev/null 2>&1; }
gib() { awk -v b="$1" 'BEGIN { printf "%.1f", b / 1073741824 }'; }

# --- OS ---------------------------------------------------------------
uname_s="$(uname -s)"
ARCH="$(uname -m)"
HOST_OS="unsupported"
case "$uname_s" in
  Darwin) HOST_OS="macos" ;;
  Linux)
    if grep -qi microsoft "${DETECT_PROC_VERSION:-/proc/version}" 2>/dev/null; then HOST_OS="wsl2"; else HOST_OS="linux"; fi ;;
  MINGW*|MSYS*|CYGWIN*) HOST_OS="windows-native" ;;
esac

# --- 기기 전체 메모리(바이트) ---------------------------------------------
HOST_MEM_BYTES=0
case "$HOST_OS" in
  macos) HOST_MEM_BYTES="$(sysctl -n hw.memsize 2>/dev/null || echo 0)" ;;
  wsl2)
    if have powershell.exe; then
      HOST_MEM_BYTES="$(powershell.exe -NoProfile -Command \
        '(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory' 2>/dev/null | tr -dc '0-9')"
    fi
    HOST_MEM_BYTES="${HOST_MEM_BYTES:-0}" ;;
  linux) HOST_MEM_BYTES="$(awk '/MemTotal/ { print $2 * 1024 }' /proc/meminfo)" ;;
esac

# --- 컨테이너 런타임 --------------------------------------------------------
RUNTIME="none"
RUNTIME_MEM_BYTES=0
DOCKER_CONTEXT=""
if have docker && docker info >/dev/null 2>&1; then
  DOCKER_CONTEXT="$(docker context show 2>/dev/null || echo "")"
  name="$(docker info --format '{{.Name}}' 2>/dev/null || echo "")"
  os="$(docker info --format '{{.OperatingSystem}}' 2>/dev/null || echo "")"
  RUNTIME_MEM_BYTES="$(docker info --format '{{.MemTotal}}' 2>/dev/null || echo 0)"
  case "$name|$os|$DOCKER_CONTEXT" in
    *orbstack*|*OrbStack*) RUNTIME="orbstack" ;;
    *docker-desktop*|*"Docker Desktop"*) RUNTIME="docker-desktop" ;;
    *colima*) RUNTIME="colima" ;;
    *rancher*) RUNTIME="rancher-desktop" ;;
    *) RUNTIME="docker-engine" ;;
  esac
elif have docker; then
  RUNTIME="not-running"
fi

# --- 내장 Kubernetes(쓰지 않아야 함) -------------------------------------------
BUILTIN_K8S="off"
if have kubectl; then
  for ctx in orbstack docker-desktop; do
    if kubectl config get-contexts -o name 2>/dev/null | grep -qx "$ctx" \
       && kubectl --context "$ctx" --request-timeout=3s get --raw /readyz >/dev/null 2>&1; then
      BUILTIN_K8S="$ctx"
    fi
  done
fi

# --- 레포 위치(WSL에서 /mnt/ 금지) ----------------------------------------------
REPO_ON_MNT="no"
case "$REPO_ROOT" in /mnt/*) REPO_ON_MNT="yes" ;; esac

# --- 80 포트 ------------------------------------------------------------
port_busy() {
  # k3d 로드밸런서가 이미 80을 쓰고 있으면 바쁜 것으로 보지 않는다.
  if have docker && docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -q 'k3d-seatline-serverlb.*:80->'; then return 1; fi
  if [ "$HOST_OS" = "wsl2" ] && have powershell.exe; then
    powershell.exe -NoProfile -Command \
      'if (Get-NetTCPConnection -LocalPort 80 -State Listen -ErrorAction SilentlyContinue) { "busy" }' 2>/dev/null | grep -q busy && return 0
  fi
  if have lsof; then lsof -nP -iTCP:80 -sTCP:LISTEN >/dev/null 2>&1 && return 0; fi
  if have ss; then ss -ltn 2>/dev/null | awk '{ print $4 }' | grep -Eq '[:.]80$' && return 0; fi
  return 1
}
HTTP_PORT="${HTTP_PORT:-}"
if [ -z "$HTTP_PORT" ]; then
  if port_busy; then HTTP_PORT=8080; else HTTP_PORT=80; fi
fi

# --- 메모리 프로필 ----------------------------------------------------------
host_gib_int=$(( HOST_MEM_BYTES / 1073741824 ))
if [ -n "${MEM_PROFILE:-}" ]; then
  :
elif [ "$HOST_MEM_BYTES" -eq 0 ]; then
  MEM_PROFILE="lite"   # 판별 실패 시 안전한 쪽
elif [ "$host_gib_int" -lt 24 ]; then
  MEM_PROFILE="lite"
else
  MEM_PROFILE="standard"
fi
if [ "$MEM_PROFILE" = "lite" ]; then RUNTIME_MEM_TARGET_GIB=10; else RUNTIME_MEM_TARGET_GIB=12; fi

# --- 경로가 갈리는 동작 ------------------------------------------------------
# 대시보드는 항상 --browser=false 로 주소만 출력한다(WSL은 브라우저를 열 수 없고, 무인 실행이라 열 필요도 없다).
case "$HOST_OS" in
  macos)  TOOLS_ON_HOST="yes" ;;   # k6·Chromium·개발 도구가 런타임 VM 밖
  *)      TOOLS_ON_HOST="no"  ;;   # WSL2/linux: 같은 메모리 안
esac

SUPPORTED="yes"
case "$HOST_OS" in macos|wsl2|linux) ;; *) SUPPORTED="no" ;; esac

cat > "$OUT_DIR/host.env" <<ENV
HOST_OS=$HOST_OS
ARCH=$ARCH
SUPPORTED=$SUPPORTED
HOST_MEM_GIB=$(gib "$HOST_MEM_BYTES")
RUNTIME=$RUNTIME
DOCKER_CONTEXT=$DOCKER_CONTEXT
RUNTIME_MEM_GIB=$(gib "$RUNTIME_MEM_BYTES")
RUNTIME_MEM_TARGET_GIB=$RUNTIME_MEM_TARGET_GIB
BUILTIN_K8S=$BUILTIN_K8S
REPO_ON_MNT=$REPO_ON_MNT
HTTP_PORT=$HTTP_PORT
MEM_PROFILE=$MEM_PROFILE
TOOLS_ON_HOST=$TOOLS_ON_HOST
ENV

# JSON(같은 값)
{
  printf '{'
  first=1
  while IFS='=' read -r k v; do
    [ -z "$k" ] && continue
    [ $first -eq 1 ] || printf ','
    first=0
    printf '"%s":"%s"' "$k" "$v"
  done < "$OUT_DIR/host.env"
  printf '}\n'
} > "$OUT_DIR/host.json"

[ "${1:-}" = "--quiet" ] || cat "$OUT_DIR/host.env"
