#!/usr/bin/env bash
# make secret-scan: gitleaks — 커밋 이력 + 작업 트리(로컬 비밀값 파일 제외). SEC8
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
cd "$REPO_ROOT"
mkdir -p "$ARTIFACTS/secret-scan"
rc=0
gitleaks git --no-banner -c .gitleaks.toml --report-path "$ARTIFACTS/secret-scan/history.json" . || rc=1
gitleaks dir --no-banner -c .gitleaks.toml --report-path "$ARTIFACTS/secret-scan/worktree.json" . || rc=1
n=$(( $(jq length "$ARTIFACTS/secret-scan/history.json") + $(jq length "$ARTIFACTS/secret-scan/worktree.json") ))
# shellcheck source=scripts/lib/result.sh
. "$REPO_ROOT/scripts/lib/result.sh"
if [ "$rc" = 0 ] && [ "$n" = 0 ]; then
  record SEC8 PASS "make secret-scan: gitleaks 커밋 이력·작업 트리 발견 0건" artifacts/secret-scan/history.json artifacts/secret-scan/worktree.json >/dev/null
  ok "secret-scan: 발견 0건"
else
  record SEC8 FAIL "gitleaks 발견 ${n}건" artifacts/secret-scan/ >/dev/null
  die "secret-scan: 발견 ${n}건 (artifacts/secret-scan/)"
fi
