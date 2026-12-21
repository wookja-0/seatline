#!/usr/bin/env bash
# make status: 노드 메모리, 파드, 토픽, 컨슈머 lag, 최근 실패 테스트 요약
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"

echo "호스트: $HOST_OS / MEM_PROFILE=$MEM_PROFILE / BASE_URL=$BASE_URL / $(now_kst)"
if ! cluster_exists || ! kc get --raw /readyz >/dev/null 2>&1; then
  echo "클러스터: 없음 또는 응답 없음 (make cluster-up)"
  exit 0
fi

echo; echo "## 노드"
if top="$(kc top nodes --no-headers 2>/dev/null)" && [ -n "$top" ]; then
  echo "$top" | while read -r name cpu cpup mem memp; do
    pct="${memp%\%}"
    flag=""; [ "$pct" -ge 85 ] && flag="  ${c_red}경고: 메모리 85% 초과 → make ui-down${c_off}"
    printf '%-28s cpu %-6s(%s)  mem %-8s(%s)%s\n' "$name" "$cpu" "$cpup" "$mem" "$memp" "$flag"
  done
else
  kc get nodes --no-headers | awk '{ printf "%-28s %s (metrics 아직 없음)\n", $1, $2 }'
fi

echo; echo "## 파드 (ns별 Running/전체, 문제 파드)"
pods="$(kc get pods -A --no-headers 2>/dev/null || true)"
echo "$pods" | awk 'NF { t[$1]++; if ($4=="Running" || $4=="Completed") r[$1]++ } END { for (n in t) printf "%-16s %d/%d\n", n, r[n], t[n] }' | sort
echo "$pods" | awk 'NF && $4!="Running" && $4!="Completed" { printf "  ! %s/%s %s %s\n", $1, $2, $3, $4 }'

echo; echo "## Kafka 토픽"
if kc get crd kafkatopics.kafka.strimzi.io >/dev/null 2>&1; then
  kc -n kafka get kafkatopic -o custom-columns='TOPIC:.spec.topicName,PARTITIONS:.spec.partitions,READY:.status.conditions[?(@.type=="Ready")].status' 2>/dev/null || true
else
  echo "(Strimzi 없음)"
fi

echo; echo "## 컨슈머 lag (그룹별 합계)"
kpod="$(kc -n kafka get pod -l strimzi.io/cluster=seatline-kafka,strimzi.io/kind=Kafka -o name 2>/dev/null | head -1)"
if [ -n "$kpod" ]; then
  lag="$(kc -n kafka exec "$kpod" -- /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
          --describe --all-groups 2>/dev/null \
        | awk '$1!="GROUP" && NF>=6 && $6 ~ /^[0-9]+$/ { s[$1]+=$6 } END { for (g in s) printf "%-32s %d\n", g, s[g] }' | sort || true)"
  if [ -n "$lag" ]; then echo "$lag"; else echo "(컨슈머 그룹 없음)"; fi
else
  echo "(Kafka 파드 없음)"
fi

echo; echo "## 최근 실패 테스트"
if ls "$ARTIFACTS"/results/*.json >/dev/null 2>&1; then
  fails="$(jq -rs '[.[] | select(.result=="FAIL")] | sort_by(.at) | reverse | .[:10][] | "\(.at)  \(.id)  \(.evidence[0] // "")"' "$ARTIFACTS"/results/*.json)"
  total="$(find "$ARTIFACTS/results" -name '*.json' | wc -l | tr -d ' ')"
  echo "결과 파일 ${total}개"
  if [ -n "$fails" ]; then echo "$fails"; else echo "(실패 없음)"; fi
else
  echo "(결과 없음)"
fi
