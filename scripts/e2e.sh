#!/usr/bin/env bash
# make e2e: Playwright 회귀(web/e2e). 결과 artifacts/e2e/playwright, ID별 artifacts/results/<ID>.json
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/result.sh
. "$REPO_ROOT/scripts/lib/result.sh"
[ -d "$REPO_ROOT/web/e2e" ] || die "web/e2e 없음"
cd "$REPO_ROOT/web"
[ -d node_modules ] || npm ci --no-audit --no-fund
npx playwright install chromium >/dev/null   # 처음 한 번 브라우저를 받는다(이미 있으면 바로 끝남)
out="$ARTIFACTS/e2e/playwright"
mkdir -p "$out"
rc=0
rm -f "$out/report.json"
BASE_URL="$BASE_URL" PLAYWRIGHT_JSON_OUTPUT_NAME="$out/report.json" npx playwright test --reporter=list,json "$@" > "$out/stdout.txt" 2>&1 || rc=$?
tail -15 "$out/stdout.txt"
# 실제 실행 결과로 ID별 기록: 통과(expected·flaky)는 PASS, 실패는 FAIL, 건너뜀(skip)은 기록하지 않는다.
# 한 ID가 여러 테스트에 있으면 하나라도 실패하면 FAIL.
if [ -f "$out/report.json" ]; then
  jq -r '.. | objects | select(has("specs")) | .specs[] | "\(.tests[0].status)\t\(.title)"' "$out/report.json" \
    | while IFS=$'\t' read -r st title; do
        # 제목 앞 [S3/S9]·[S11/S12/D13]처럼 한 괄호에 ID가 여럿일 수 있다
        for id in $(grep -oE '\[[A-Z]+[0-9]+(/[A-Z]+[0-9]+)*\]' <<<"$title" | tr -d '[]' | tr '/' ' '); do echo "$id $st"; done
      done | sort | awk '{ if ($2=="unexpected") bad[$1]=1; else if ($2=="expected" || $2=="flaky") good[$1]=1 }
                         END { for (i in bad) print i, "FAIL"; for (i in good) if (!(i in bad)) print i, "PASS" }' \
    | while read -r id res; do record "$id" "$res" "make e2e (Playwright web/e2e $*)" "artifacts/e2e/playwright/stdout.txt" >/dev/null; echo "$res $id"; done
fi
[ "$rc" = 0 ] || die "e2e 실패 (artifacts/e2e/playwright/stdout.txt)"
ok "e2e 통과"
