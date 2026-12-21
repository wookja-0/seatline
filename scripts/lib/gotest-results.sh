#!/usr/bin/env bash
# go test -json 출력(stdin)을 읽어 Test<ID>_ 이름의 결과를 artifacts/results/<ID>.json 으로 기록하고,
# 사람이 읽는 요약을 출력한다. 실패가 있으면 exit 1.
#   go test -json ./... | scripts/lib/gotest-results.sh <svc> <unit|int>
set -euo pipefail
# shellcheck source=scripts/lib/result.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/result.sh"
svc="$1" kind="$2"
log="$ARTIFACTS/test/$svc-$kind.jsonl"
mkdir -p "$(dirname "$log")"
cat > "$log"
# 패키지·테스트 실패 출력
jq -r 'select(.Action=="output" and (.Output|test("^(--- FAIL|FAIL|ok|panic)"))) | .Output' "$log" | sed 's/\n$//' || true
fails="$(jq -r 'select(.Action=="fail") | "\(.Package) \(.Test // "")"' "$log")"
# ID별 결과(서브테스트는 부모 ID로 묶음)
jq -rs '
  [ .[] | select((.Action=="pass" or .Action=="fail") and .Test != null)
        | (.Test | capture("^Test(?<id>[A-Z]+[0-9]+)_")?) as $m | select($m != null)
        | {id: $m.id, test: .Test, ok: (.Action=="pass")} ]
  | group_by(.id)[] | "\(.[0].id)\t\(all(.ok))\t\([.[].test] | unique | join(","))"' "$log" |
while IFS=$'\t' read -r id passed tests; do
  if [ "$passed" = "true" ]; then r=PASS; else r=FAIL; fi
  record "$id" "$r" "go test ($svc $kind): $tests" "${log#"$REPO_ROOT"/}" >/dev/null
  echo "$r $id ($svc $kind)"
done
if [ -n "$fails" ]; then echo "FAIL $svc $kind: $(echo "$fails" | head -3 | tr '\n' ';')"; exit 1; fi
