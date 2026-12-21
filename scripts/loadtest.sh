#!/usr/bin/env bash
# make loadtest [VUS=1000] [SHOW_INDEX=0] [EVENT_ID=<대표 공연>]: k6 오픈 러시 → 결과 정리 → 정합성(L4) → docs/loadtest.md 한 행 추가
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/result.sh
. "$REPO_ROOT/scripts/lib/result.sh"
require_cluster
VUS="${VUS:-1000}"
RUN="$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
OUT="$ARTIFACTS/load/$RUN"; mkdir -p "$OUT"
if [ "$MEM_PROFILE" = lite ] && [ "$VUS" -gt 2000 ]; then
  warn "MEM_PROFILE=lite: VU를 2000으로 제한(docs/local-setup.md 메모리 프로필, 한계로 기록)"
  VUS=2000
fi
log "부하 전 노드 상태"; "$REPO_ROOT/scripts/status.sh" > "$OUT/status-before.txt" 2>&1 || true
log "k6 open-rush VUS=$VUS (결과 $OUT)"
rc=0
k6 run --quiet --summary-export "$OUT/summary.json" -e BASE_URL="$BASE_URL" -e VUS="$VUS" -e RUN_ID="$RUN" \
  -e SHOW_INDEX="${SHOW_INDEX:-0}" -e EVENT_ID="${EVENT_ID:-}" "$REPO_ROOT/load-test/open-rush.js" > "$OUT/k6.txt" 2>&1 || rc=$?
tail -30 "$OUT/k6.txt"
"$REPO_ROOT/scripts/status.sh" > "$OUT/status-after.txt" 2>&1 || true
mem="$(grep -o 'mem [^ ]* *([0-9]*%)' "$OUT/status-after.txt" | head -1 | grep -o '[0-9]*%' || echo '?')"

m() { jq -r "$1 // 0" "$OUT/summary.json"; }
q95="$(m '.metrics["http_req_duration{api:queue}"]["p(95)"]')"
r95="$(m '.metrics["http_req_duration{api:reservation,expected:yes}"]["p(95)"]')"
p5="$(m '.metrics.http_5xx.value')"; p429="$(m '.metrics.http_429.value')"
unexp="$(m '.metrics.unexpected_failures.count')"; conf="$(m '.metrics.reservations_confirmed.count')"

log "정합성(L4): 초과 판매, 좌석 상태 = 캐시, 확정 수 = 메일 수"
sleep 20   # 메일·캐시 반영 대기
over="$(kc -n data exec -i postgres-0 -- psql -U postgres -d reservation_db -tA < "$REPO_ROOT/scripts/verify/oversell.sql" | grep -c . || true)"
ev="${EVENT_ID:-$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')}"
show="$(curl -s "$BASE_URL/api/events/$ev" | jq -r ".shows[${SHOW_INDEX:-0}].id")"
kc -n data exec postgres-0 -- psql -U postgres -d reservation_db -tA -F' ' -c "select seat_id, state from seat_states where show_id='$show' order by 1" > "$OUT/db-seats.txt"
kc -n data exec redis-0 -- redis-cli --raw hgetall "catalog:seat:$show" | paste - - | awk '{split($2,a,":"); print $1, a[1]}' | sort > "$OUT/cache-seats.txt"
mismatch="$(diff <(sort "$OUT/db-seats.txt") "$OUT/cache-seats.txt" | grep -c '^[<>]' || true)"
confirmed_events="$(kc -n data exec postgres-0 -- psql -U postgres -d reservation_db -tAc "select count(*) from outbox where topic='reservation.confirmed'")"
mails="$(kc -n data exec postgres-0 -- psql -U postgres -d notification_db -tAc "select count(*) from sent_mails where mail_type='M1'")"
echo "초과 판매 $over, 좌석 상태 불일치 $mismatch, 확정 이벤트 $confirmed_events / M1 메일 $mails"

ok_thr=$([ "$rc" = 0 ] && echo yes || echo no)
verdict=PASS
[ "$ok_thr" = yes ] && [ "$over" = 0 ] && [ "$mismatch" = 0 ] && [ "$confirmed_events" = "$mails" ] || verdict=FAIL
jq -n --arg run "$RUN" --argjson vus "$VUS" --arg q95 "$q95" --arg r95 "$r95" --arg p5 "$p5" --arg p429 "$p429" --arg unexp "$unexp" \
  --arg conf "$conf" --arg over "$over" --arg mm "$mismatch" --arg ce "$confirmed_events" --arg mails "$mails" --arg mem "$mem" --arg v "$verdict" \
  '{run:$run,vus:$vus,queue_p95_ms:($q95|tonumber),reservation_p95_ms:($r95|tonumber),rate_5xx:($p5|tonumber),rate_429:($p429|tonumber),
    unexpected_failures:($unexp|tonumber),confirmed:($conf|tonumber),oversell:($over|tonumber),seat_cache_mismatch:($mm|tonumber),
    confirmed_events:($ce|tonumber),m1_mails:($mails|tonumber),node_mem_after:$mem,verdict:$v}' > "$OUT/result.json"
cat "$OUT/result.json"
commit="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
row="$(printf '| %s | %s | %s | %.0fms | %.0fms | %.2f%% | %.2f%% | %s | %s / %s | %s | %s |' \
  "$(TZ=Asia/Seoul date '+%Y-%m-%d %H:%M')" "$commit" "$VUS" "$q95" "$r95" "$(awk -v x="$p429" 'BEGIN{print x*100}')" "$(awk -v x="$p5" 'BEGIN{print x*100}')" \
  "$over" "$confirmed_events" "$mails" "$mem" "$verdict")"
# 표의 마지막 행 뒤에 넣는다(표 아래 메모는 그대로 둔다)
lt="$REPO_ROOT/docs/loadtest.md"
awk -v row="$row" '{l[NR]=$0} /^## 실패 원인/{stop=1} !stop && (/^\|---/||/^\| 20/){last=NR} END{for(i=1;i<=NR;i++){print l[i]; if(i==last) print row}}' "$lt" > "$lt.tmp" && mv "$lt.tmp" "$lt"
[ "$verdict" = PASS ] || die "loadtest 판정 FAIL (artifacts/load/$RUN)"
ok "loadtest PASS (VUS=$VUS)"
