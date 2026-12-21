#!/usr/bin/env bash
# 테스트 결과 기록: artifacts/results/<ID>.json
#   scripts/lib/result.sh record <ID> PASS|FAIL|SKIP <근거...>
#   또는 source 후 record <ID> PASS <근거...>
# 형식: { id, result, evidence: [...], at, host_os, mem_profile } (docs/testing.md "테스트 ID")
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

record() {
  local id="$1" res="$2"; shift 2
  case "$res" in PASS|FAIL|SKIP) ;; *) die "result는 PASS|FAIL|SKIP: $res" ;; esac
  mkdir -p "$ARTIFACTS/results"
  jq -n --arg id "$id" --arg r "$res" --arg at "$(now_kst)" \
        --arg os "$HOST_OS" --arg mp "$MEM_PROFILE" \
        --args '{id:$id, result:$r, evidence:$ARGS.positional, at:$at, host_os:$os, mem_profile:$mp}' "$@" \
    > "$ARTIFACTS/results/$id.json"
  printf '%s %s %s\n' "$res" "$id" "${1:-}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  cmd="${1:-}"; shift || true
  case "$cmd" in
    record) record "$@" ;;
    *) die "사용: result.sh record <ID> PASS|FAIL|SKIP <근거...>" ;;
  esac
fi
