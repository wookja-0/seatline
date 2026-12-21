#!/usr/bin/env bash
# Istio 실험 측정(docs/istio.md 4–9): 적용 → 측정 → 원복 → 원복 확인. 수치는 artifacts/experiments/<id>-<시각>/에 남기고
# docs/experiments.md 기록의 근거로 쓴다. 사용: scripts/verify/experiments.sh i4|i5|i6|i7|i8|i9
# 실험마다 통과 기준(need)을 확인해 I4–I9(i5는 S16, i9는 S15도)을 artifacts/results에 기록한다. 기준을 못 넘어도 원복까지는 한다.
# GitOps 모드에서는 selfHeal이 i6의 kubectl set env를 되돌리므로 gitops-up 전에 돌린다.
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
id="${1:?i4|i5|i6|i7|i8|i9}"
OUT="$ARTIFACTS/experiments/$id-$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"; mkdir -p "$OUT"
exec > >(tee "$OUT/run.log") 2>&1
# shellcheck source=scripts/lib/result.sh
. "$REPO_ROOT/scripts/lib/result.sh"
exp() { NAME="$1" "$REPO_ROOT/scripts/experiment.sh" "$2"; }
FAILS=()
need() { local d="$1"; shift; if "$@"; then echo "ok   $d"; else echo "FAIL $d"; FAILS+=("$d"); fi; }
codes() { awk -v c="$2" '$1==c' "$OUT/$1.txt" | wc -l | xargs; }   # <라벨> <HTTP 코드> → 건수
n429() { grep -oE '[0-9]+ 429' <<<"$1" | awk '{print $1}' | head -1 | grep . || echo 0; }
jaeger_trace() { kc -n istio-system exec deploy/jaeger -- wget -qO- "http://localhost:16686/jaeger/api/traces/$1" 2>/dev/null || echo '{}'; }
proxy_stats() { # <deploy> <grep 패턴>: 해당 파드 sidecar의 Envoy 통계
  kc -n seatline exec "deploy/$1" -c istio-proxy -- pilot-agent request GET stats | grep -E "$2" || true
}

# pay_once: 새 계정으로 1석 선점 → 결제 시작 → 결제창 승인 → confirm. "<HTTP 상태> <초> <paymentId>" 출력
pay_once() {
  if ! new_user >/dev/null; then echo "SETUP_FAIL 0 - new_user"; return 0; fi
  if ! hold_seats 1 1 > "$OUT/last-setup.log"; then echo "SETUP_FAIL 0 - hold: $(tail -1 "$OUT/last-setup.log")"; return 0; fi
  if ! start_payment > "$OUT/last-setup.log"; then echo "SETUP_FAIL 0 - payment: $(tail -1 "$OUT/last-setup.log")"; return 0; fi
  pg_authorize approve
  [ -n "$PG_TOKEN" ] || { echo "SETUP_FAIL 0 - authorize: $PG_LOCATION"; return 0; }
  local t0 t1; t0="$(perl -MTime::HiRes=time -e 'printf "%.3f", time')"
  req POST /api/payments/confirm "$(jq -nc --arg p "$PAY_ID" --arg t "$PG_TOKEN" --argjson a "$RES_AMOUNT" '{paymentId:$p,pgToken:$t,amount:$a}')" "$TOKEN"
  t1="$(perl -MTime::HiRes=time -e 'printf "%.3f", time')"
  echo "$HTTP_STATUS $(awk -v a="$t0" -v b="$t1" 'BEGIN{printf "%.1f", b-a}') $PAY_ID"
}
pay_many() { # <횟수> → $OUT/<라벨>.txt, 상태 코드별 개수 출력
  local n="$1" label="$2" i
  for i in $(seq 1 "$n"); do pay_once; done > "$OUT/$label.txt"
  echo "[$label] 상태별: $(awk '{print $1}' "$OUT/$label.txt" | sort | uniq -c | xargs)"
  echo "[$label] 3초 넘게 걸린 승인: $(awk '$2>=3' "$OUT/$label.txt" | wc -l | xargs)/$n"
}
burst_429() { # <요청 수>: /api/queue 에 동시 50개로 보내 429 개수
  local show; show="$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id' | xargs -I{} curl -s "$BASE_URL/api/events/{}" | jq -r '.shows[0].id')"
  seq 1 "$1" | xargs -P 50 -I{} curl -s -o /dev/null -w '%{http_code}\n' "$BASE_URL/api/queue/$show/stats" | sort | uniq -c | xargs
}

case "$id" in
  i4)
    b0="$(burst_429 300)"; echo "기본 버킷(400/200/1s) 300건: $b0"
    exp i4-ratelimit-tight apply; sleep 5
    b1="$(burst_429 300)"; echo "실험 버킷(40/20/1s) 300건: $b1"
    exp i4 revert; sleep 5
    b2="$(burst_429 300)"; echo "원복 후 300건: $b2"
    need "기본 버킷 429 없음" [ "$(n429 "$b0")" = 0 ]
    need "실험 버킷 429가 200건 넘음" [ "$(n429 "$b1")" -gt 200 ]
    need "원복 후 429 없음" [ "$(n429 "$b2")" = 0 ] ;;
  i5)
    exp i5-fault-pg-confirm apply; sleep 5
    pay_many 20 fault
    echo "payment 로그 CONFIRM_FAILED 사유: $(kc -n seatline logs deploy/payment -c payment --since=5m | grep -c 'mock-pg 승인 실패' || true)"
    echo "trace(실패 1건): $(kc -n seatline logs deploy/payment -c payment --since=5m | grep 'mock-pg 승인 실패' | tail -1 | jq -r .trace_id)"
    s16=0
    echo "== S16 random"; (cd "$REPO_ROOT/web" && E2E_FAULT=random E2E_RUN="$OUT" npx playwright test s16-pg-fault --reporter=list) || s16=1
    exp i5 revert; exp i5-fault-pg-confirm-all apply; sleep 5
    echo "== S16 all"; (cd "$REPO_ROOT/web" && E2E_FAULT=all E2E_RUN="$OUT" npx playwright test s16-pg-fault --reporter=list) || s16=1
    exp i5 revert; sleep 5
    pay_many 3 reverted
    need "장애 주입 중 402 CONFIRM_FAILED가 있음" [ "$(codes fault 402)" -gt 0 ]
    need "장애 주입 중 5xx 없음(평문 503도 402로)" [ "$(awk '$1>=500' "$OUT/fault.txt" | wc -l | xargs)" = 0 ]
    need "원복 후 3건 모두 200" [ "$(codes reverted 200)" = 3 ]
    if [ "$s16" = 0 ]; then record S16 PASS "장애 주입 중 결제: random·all(3회째 보상 화면)" "${OUT#"$REPO_ROOT"/}/run.log"
    else record S16 FAIL "S16 Playwright 실패" "${OUT#"$REPO_ROOT"/}/run.log"; FAILS+=(S16); fi ;;
  i6)
    exp i6-timeout-retry apply; sleep 5
    pay_many 10 retry
    sleep 10   # 트레이스 수집 대기
    echo "결제별 mock-pg confirm 시도(Jaeger inbound span 상태) / mock-pg 승인 로그 수:"
    awk '$1==200 || $1==402 {print $1, $3}' "$OUT/retry.txt" | while read -r code p; do
      tid="$(kc -n seatline logs deploy/payment -c payment --since=10m | grep "$p" | grep -E 'payment confirmed|mock-pg 승인 실패' | tail -1 | jq -r .trace_id)"
      tries="$(jaeger_trace "$tid" | jq -r '[.data[0].spans[] | select(.operationName|test("mock-pg")) | select(any(.tags[]; .key=="upstream_cluster" and (.value|startswith("inbound")))) | (.tags[]|select(.key=="http.status_code")|.value|tostring)] | join(",")')"
      approved="$(kc -n seatline logs -l app.kubernetes.io/name=mock-pg -c mock-pg --since=10m --tail=-1 2>/dev/null </dev/null | grep "$p" | grep -c 'payment approved' || true)"
      echo "  $code $p trace=$tid 시도=[$tries] 승인=$approved"
    done | tee "$OUT/attempts.txt"
    retried="$(awk -F'[][]' '{n=split($2,a,","); if (n>1) c++} END {print c+0}' "$OUT/attempts.txt")"
    echo "재시도가 있었던 결제: $retried/$(wc -l < "$OUT/attempts.txt" | xargs)"
    exp i6 revert; sleep 5
    pay_many 3 reverted
    need "재시도가 트레이스에 보임" [ "$retried" -gt 0 ]
    need "승인된 결제는 모두 mock-pg 승인 1건" [ "$(awk '$1==200 && $NF!="승인=1"' "$OUT/attempts.txt" | wc -l | xargs)" = 0 ]
    need "원복 후 3건 모두 200" [ "$(codes reverted 200)" = 3 ] ;;
  i7)
    exp i7-circuit-breaker apply; sleep 10
    pay_many 20 breaker
    proxy_stats payment 'mock-pg\.seatline\.svc\.cluster\.local;?\.(outlier_detection\.(ejections_active|ejections_enforced_total|ejections_enforced_consecutive_5xx)|upstream_rq_(2xx|5xx|retry)):' | tee "$OUT/outlier.txt"
    exp i7 revert; sleep 5
    pay_many 3 reverted
    need "faulty 파드 ejection(ejections_enforced_total ≥ 1)" [ "$(awk -F': ' '/confirm.*ejections_enforced_total/ {print $2}' "$OUT/outlier.txt" | head -1 | grep . || echo 0)" -ge 1 ]
    need "ejection 뒤 승인 성공이 실패보다 많음" [ "$(codes breaker 200)" -gt "$(codes breaker 402)" ]
    need "원복 후 3건 모두 200" [ "$(codes reverted 200)" = 3 ] ;;
  i8)
    for w in 10 50 100; do
      exp "i8-canary-catalog-$w" apply; sleep 5
      need "catalog v2 $w% ±5%p" "$REPO_ROOT/scripts/verify/canary.sh" catalog "$w"
    done
    exp i8 revert; sleep 5
    need "원복 후 v2 0%" "$REPO_ROOT/scripts/verify/canary.sh" catalog 0 ;;
  i9)
    exp i9-canary-web-0 apply; sleep 5
    need "쿠키 없으면 web v2 0%" "$REPO_ROOT/scripts/verify/canary.sh" web 0
    need "쿠키 canary=1이면 항상 v2" "$REPO_ROOT/scripts/verify/canary.sh" web-cookie
    echo "== S15"
    if (cd "$REPO_ROOT/web" && E2E_CANARY=1 E2E_RUN="$OUT" npx playwright test s15-ui-canary --reporter=list); then
      record S15 PASS "쿠키 canary=1 → 푸터 web v2, 없으면 web v1" "${OUT#"$REPO_ROOT"/}/run.log"
    else record S15 FAIL "S15 Playwright 실패" "${OUT#"$REPO_ROOT"/}/run.log"; FAILS+=(S15); fi
    for w in 10 100; do exp "i9-canary-web-$w" apply; sleep 5; need "web v2 $w% ±5%p" "$REPO_ROOT/scripts/verify/canary.sh" web "$w"; done
    exp i9 revert; sleep 5
    need "원복 후 v2 0%" "$REPO_ROOT/scripts/verify/canary.sh" web 0 ;;
  *) die "i4|i5|i6|i7|i8|i9" ;;
esac
echo "근거: ${OUT#"$REPO_ROOT"/}"
I="I${id#i}"
if [ "${#FAILS[@]}" -eq 0 ]; then record "$I" PASS "실험 적용·측정·원복 기준 통과(docs/istio.md ${id#i})" "${OUT#"$REPO_ROOT"/}/run.log"
else record "$I" FAIL "기준 미달: ${FAILS[*]}" "${OUT#"$REPO_ROOT"/}/run.log"; exit 1; fi
