#!/usr/bin/env bash
# make lint|test|test-int [SVC=]: 서비스 종류별로 린트·단위·통합 테스트. 결과는 artifacts/results/<ID>.json
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
what="${1:?lint|test|test-int}"
read -r -a svcs <<<"$(selected_services)"
failed=()
for s in "${svcs[@]}"; do
  dir="$(svc_dir "$s")"; kind="$(svc_kind "$s")"
  log "$what $s ($kind)"
  case "$what:$kind" in
    lint:go) (cd "$dir" && golangci-lint run --config "$REPO_ROOT/.golangci.yml" ./... && golangci-lint run --config "$REPO_ROOT/.golangci.yml" --build-tags integration ./...) || failed+=("$s") ;;
    test:go) (cd "$dir" && go test -json -count=1 ./... | "$REPO_ROOT/scripts/lib/gotest-results.sh" "$s" unit) || failed+=("$s") ;;
    test-int:go) (cd "$dir" && go test -json -count=1 -tags integration ./integration/... | "$REPO_ROOT/scripts/lib/gotest-results.sh" "$s" int) || failed+=("$s") ;;
    *:node|*:web|*:python) make -C "$dir" "$what" || failed+=("$s") ;;
    *) die "모르는 종류: $s" ;;
  esac
done
if [ "$what" = lint ] && [ -z "${SVC:-}" ]; then
  log "lint scripts (shellcheck), chart (helm lint)"
  shellcheck -x "$REPO_ROOT"/scripts/*.sh "$REPO_ROOT"/scripts/*/*.sh || failed+=(shellcheck)
  hm lint "$REPO_ROOT/deploy/charts/service" --set name=lint >/dev/null || failed+=(helm-lint)
  # kit 공유 모듈
  (cd "$REPO_ROOT/libs/go/kit" && golangci-lint run --config "$REPO_ROOT/.golangci.yml" ./... && go test -json -count=1 ./... | "$REPO_ROOT/scripts/lib/gotest-results.sh" kit unit) || failed+=(kit)
fi
[ "${#failed[@]}" -eq 0 ] || die "$what 실패: ${failed[*]}"
ok "$what 통과: ${svcs[*]}"
