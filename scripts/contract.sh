#!/usr/bin/env bash
# make contract: 이벤트 계약(K1 발행 스키마, K2 예시 소비) + OpenAPI(K3). 서비스별 결과를 모아 K1–K3 기록.
set -euo pipefail
# shellcheck source=scripts/lib/result.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/result.sh"
OUT="$ARTIFACTS/contract"; mkdir -p "$OUT"
k1=(); k2=(); k1f=(); k2f=()
run() { # ID 이름 명령...
  local id="$1" name="$2"; shift 2
  log "$id $name"
  if "$@" >"$OUT/$id-$name.log" 2>&1; then
    if [ "$id" = K1 ]; then k1+=("$name"); else k2+=("$name"); fi
  else
    tail -5 "$OUT/$id-$name.log"
    if [ "$id" = K1 ]; then k1f+=("$name"); else k2f+=("$name"); fi
  fi
}
S="$REPO_ROOT/services"
for n in payment notification; do make -s -C "$S/$n" deps; done   # 새로 클론한 직후 make contract만 실행해도 되도록 Node 의존성을 먼저 설치
run K1 examples bash -c "cd $REPO_ROOT/libs/go/kit && go test -count=1 -run TestK1 ./contract/"
run K1 reservation bash -c "cd $S/reservation && go test -count=1 -tags integration ./integration/"   # K1은 다른 테스트의 outbox 결과를 본다
run K1 expiry-worker bash -c "cd $S/expiry-worker && go test -count=1 -tags integration -run TestX1 ./integration/"
run K1 payment bash -c "cd $S/payment && npm run test:int -- -t 'K1|PY|R2|R4|R8'"
run K1 notification bash -c "cd $S/notification && npm run test:int -- -t 'K1'"
run K2 event-catalog bash -c "cd $S/event-catalog && go test -count=1 -tags integration -run TestK2 ./integration/"
run K2 reservation bash -c "cd $S/reservation && go test -count=1 -tags integration -run TestK2 ./integration/"
run K2 payment bash -c "cd $S/payment && npm run test:int -- -t 'K2'"
run K2 notification bash -c "cd $S/notification && npm run test:int -- -t 'K2'"
run K2 analytics bash -c "cd $S/analytics && uv run pytest -q -k k2"
log "K3 OpenAPI ↔ docs/api.md"
if uv run --quiet --with pyyaml python "$REPO_ROOT/scripts/contract/openapi_check.py" >"$OUT/K3.log" 2>&1; then k3=PASS; else k3=FAIL; fi
cat "$OUT/K3.log"
rel="${OUT#"$REPO_ROOT"/}"
if [ "${#k1f[@]}" -eq 0 ]; then record K1 PASS "발행 이벤트 스키마: ${k1[*]}" "$rel"; else record K1 FAIL "실패: ${k1f[*]}" "$rel"; fi
if [ "${#k2f[@]}" -eq 0 ]; then record K2 PASS "예시 이벤트 소비: ${k2[*]}" "$rel"; else record K2 FAIL "실패: ${k2f[*]}" "$rel"; fi
record K3 "$k3" "OpenAPI 경로·코드 = docs/api.md" "$rel/K3.log"
[ "${#k1f[@]}" -eq 0 ] && [ "${#k2f[@]}" -eq 0 ] && [ "$k3" = PASS ] || die "contract 실패"
ok "contract 통과"
