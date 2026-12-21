#!/usr/bin/env bash
# 확정 이벤트(reservation.confirmed)를 빠르게 N건 가까이 만든다(KEDA·N12·O5 확인용, docs/operations.md KEDA).
#   scripts/ops/burst-confirmed.sh [N=600] [EVENT_ID=<좌석이 남은 OPEN 공연>] [SHOW_INDEX=0]
#   k6 open-rush(실제 가입 → 대기열 → 좌석 → 결제 → 승인)를 N VU로 한 번 돌린다. VU당 1–2석이라 좌석이 남은 회차를 고른다.
#   docs/loadtest.md에는 기록하지 않는다. 결과 artifacts/ops/burst-<시각>/
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/common.sh"
require_cluster
N="${N:-600}"
OUT="$ARTIFACTS/ops/burst-$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"; mkdir -p "$OUT"
log "k6 open-rush VUS=$N ${EVENT_ID:+EVENT_ID=$EVENT_ID }SHOW_INDEX=${SHOW_INDEX:-0} → $OUT"
RUN_ID="burst-$(date +%s)"; echo "$RUN_ID" > "$OUT/run-id"   # 계정 load+<RUN_ID>-<i>@example.com
k6 run --quiet --summary-export "$OUT/summary.json" -e BASE_URL="$BASE_URL" -e VUS="$N" -e RUN_ID="$RUN_ID" \
  -e SHOW_INDEX="${SHOW_INDEX:-0}" -e EVENT_ID="${EVENT_ID:-}" "$REPO_ROOT/load-test/open-rush.js" > "$OUT/k6.txt" 2>&1 || true
confirmed="$(jq -r '.metrics.reservations_confirmed.count // 0' "$OUT/summary.json")"
echo "$confirmed" > "$OUT/confirmed.txt"
echo "$OUT" > "$ARTIFACTS/ops/last-burst"
ok "확정 $confirmed건 (artifacts/${OUT#"$ARTIFACTS"/})"
