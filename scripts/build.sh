#!/usr/bin/env bash
# make build [SVC=a,b]: 이미지 빌드(태그 dev + git 짧은 SHA). 동시 빌드 수 BUILD_JOBS(lite 1, standard 2).
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
read -r -a svcs <<<"$(selected_services)"
tag="$(image_tag)"
jobs="${BUILD_JOBS:-1}"
mkdir -p "$REPO_ROOT/.host/images" "$ARTIFACTS/build"

build_one() {
  local s="$1" dir kind ctx file
  dir="$(svc_dir "$s")"; kind="$(svc_kind "$s")"
  case "$kind" in
    go) ctx="$REPO_ROOT"; file="$dir/Dockerfile" ;;   # libs/go/kit 공유 모듈 때문에 레포 루트
    *) ctx="$dir"; file="$dir/Dockerfile" ;;
  esac
  local extra=()
  [ "$s" = web ] && extra=(--build-arg "APP_VERSION=${APP_VERSION:-v1}")
  if docker build -q -f "$file" -t "localhost:5001/$s:dev" -t "localhost:5001/$s:$tag" "${extra[@]}" "$ctx" >"$ARTIFACTS/build/$s.log" 2>&1; then
    echo "$tag" > "$REPO_ROOT/.host/images/$s.tag"
    echo "built $s:$tag ($(docker image inspect "localhost:5001/$s:$tag" --format '{{.Size}}' | awk '{ printf "%.0fMB", $1/1e6 }'))"
  else
    tail -20 "$ARTIFACTS/build/$s.log"
    echo "FAIL build $s (artifacts/build/$s.log)"; return 1
  fi
}

pids=(); failed=0
for s in "${svcs[@]}"; do
  build_one "$s" & pids+=($!)
  if [ "${#pids[@]}" -ge "$jobs" ]; then wait "${pids[0]}" || failed=1; pids=("${pids[@]:1}"); fi
done
for p in "${pids[@]}"; do wait "$p" || failed=1; done
[ "$failed" = 0 ] || die "build 실패"
ok "build 완료: ${svcs[*]} (tag $tag)"
