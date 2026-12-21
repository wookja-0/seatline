#!/usr/bin/env bash
# make dlq-replay [DRY_RUN=1]: notification.dlq 재처리(docs/notification.md "DLQ 재처리").
# notification 파드 안에서 dist/dlq-replay.js 를 실행한다(같은 DB·Kafka·SMTP 설정).
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/common.sh"
require_cluster
args=()
[ "${DRY_RUN:-0}" = "1" ] && args+=(--dry-run)
log "notification.dlq 재처리${DRY_RUN:+ (DRY_RUN=$DRY_RUN)}"
kc -n seatline exec deploy/notification -c notification -- node dist/dlq-replay.js "${args[@]}"
ok "dlq-replay 완료"
