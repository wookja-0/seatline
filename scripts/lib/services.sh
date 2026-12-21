#!/usr/bin/env bash
# 서비스 목록과 종류. 아직 디렉터리가 없는 서비스는 자동으로 빠진다.
# shellcheck disable=SC2034
ALL_SERVICES=(user event-catalog reservation queue payment mock-pg expiry-worker notification analytics web)

svc_kind() {
  case "$1" in
    event-catalog|queue|reservation|mock-pg|expiry-worker) echo go ;;
    user|payment|notification) echo node ;;
    analytics) echo python ;;
    web) echo web ;;
    *) echo unknown ;;
  esac
}

svc_dir() { if [ "$1" = web ]; then echo "$REPO_ROOT/web"; else echo "$REPO_ROOT/services/$1"; fi; }

# SVC= 가 있으면 그 하나, 없으면 디렉터리가 있는 전부
selected_services() {
  local s out=()
  if [ -n "${SVC:-}" ]; then
    for s in ${SVC//,/ }; do
      [ -d "$(svc_dir "$s")" ] || die "서비스 없음: $s"
      out+=("$s")
    done
  else
    for s in "${ALL_SERVICES[@]}"; do [ -d "$(svc_dir "$s")" ] && out+=("$s"); done
  fi
  echo "${out[@]}"
}

# 이미지 태그: git 짧은 SHA(작업 트리가 더러우면 -dirty-<시각>). make build가 .host/images/<svc>.tag 에 남긴다.
image_tag() {
  local sha; sha="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo nogit)"
  if [ -n "$(git -C "$REPO_ROOT" status --porcelain 2>/dev/null)" ]; then sha="$sha-dirty-$(date +%s)"; fi
  echo "$sha"
}
last_tag() { cat "$REPO_ROOT/.host/images/$1.tag" 2>/dev/null || echo dev; }
