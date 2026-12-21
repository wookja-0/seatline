#!/usr/bin/env bash
# canary 비율 확인(docs/istio.md 8·9): Gateway로 N회 호출해 v2 비율이 기대 가중치 ±5%p인지 본다.
#   scripts/verify/canary.sh catalog <v2 가중치%>   # 응답 헤더 x-catalog-version
#   scripts/verify/canary.sh web <v2 가중치%>       # 푸터 "web v2"(SSR HTML)
#   scripts/verify/canary.sh web-cookie             # 쿠키 canary=1 이면 항상 v2, 없으면 가중치대로(S15 보조)
# 환경: N(기본 200)
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/common.sh"
target="${1:?catalog|web|web-cookie}"; want="${2:-}"; N="${N:-200}"

is_v2() { # $1=catalog|web, $2=추가 curl 인자
  case "$1" in
    catalog) grep -qi '^x-catalog-version: *v2' <<<"$(curl -s -o /dev/null -D - "$BASE_URL/api/events?featured=true")" ;;
    web) grep -qE 'web (<!-- -->)?v2' <<<"$(curl -s ${2:+-H "$2"} "$BASE_URL/")" ;;
  esac
}

count() { local v2=0 _; for _ in $(seq 1 "$N"); do if is_v2 "$1" "${2:-}"; then v2=$((v2 + 1)); fi; done; echo "$v2"; }

case "$target" in
  catalog|web)
    [ -n "$want" ] || die "기대 v2 가중치(%)가 필요함"
    v2="$(count "$target")"
    echo "$target: v2 $v2/$N = $(awk -v a="$v2" -v n="$N" 'BEGIN{printf "%.1f", a*100/n}')% (기대 ${want}% ±5%p)"
    # 내림 없이 비교: (want-5)·N ≤ 100·v2 ≤ (want+5)·N
    [ $((v2 * 100)) -ge $(((want - 5) * N)) ] && [ $((v2 * 100)) -le $(((want + 5) * N)) ] || die "비율 벗어남"
    ok "$target canary ${want}% 확인" ;;
  web-cookie)
    v2="$(N=20 count web "Cookie: canary=1")"
    echo "쿠키 canary=1: v2 $v2/20"
    [ "$v2" = 20 ] || die "쿠키가 있는데 v1로 감"
    ok "쿠키 canary=1 → 항상 web v2" ;;
  *) die "catalog|web|web-cookie" ;;
esac
