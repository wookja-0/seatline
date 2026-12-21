#!/usr/bin/env bash
# make push [SVC=]: localhost:5001 로 push (dev + 마지막 빌드 태그)
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
read -r -a svcs <<<"$(selected_services)"
for s in "${svcs[@]}"; do
  t="$(last_tag "$s")"
  if ! docker push -q "localhost:5001/$s:dev" >/dev/null || ! docker push -q "localhost:5001/$s:$t" >/dev/null; then die "push 실패: $s"; fi
  echo "pushed $s:$t"
done
ok "push 완료"
