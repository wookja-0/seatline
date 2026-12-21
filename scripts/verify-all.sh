#!/usr/bin/env bash
# make verify-all: docs/testing.md 순서. 앞 단계가 실패해도 끝까지 돌고 마지막에 실패 목록 출력.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
ORDER=(platform services auth catalog reservation-sync sync-api saga istio security observability queue admin oversell)
failed=()
for f in "${ORDER[@]}"; do
  s="$REPO_ROOT/scripts/verify/$f.sh"
  [ -x "$s" ] || { warn "건너뜀(아직 없음): $f"; continue; }
  log "verify $f"
  "$s" || failed+=("$f")
done
[ "${#failed[@]}" -eq 0 ] || die "verify-all 실패: ${failed[*]}"
log "verify-all 통과"
