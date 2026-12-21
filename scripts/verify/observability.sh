#!/usr/bin/env bash
# O1 O2 O3 O4 O7: 트레이스 전파(HTTP·Kafka), 서비스 메트릭 이름, Kafka 컨슈머 lag 메트릭, 대시보드 패널 데이터, 로그 trace_id
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init observability
proxy() { kc get --raw "/api/v1/namespaces/$1/services/$2/proxy$3"; }
log_trace() { # 서비스 로그에서 msg·필드로 trace_id 찾기
  kc -n seatline logs "deploy/$1" -c "$1" --since=5m | grep "\"$2\"" | grep "$3" | tail -1 | jq -r .trace_id
}
trace_services() {
  local tid="$1" i out
  for i in $(seq 1 20); do
    out="$(proxy istio-system tracing:80 "/jaeger/api/traces/$tid" 2>/dev/null | jq -r '[.data[0].processes[].serviceName] | unique | join(" ")' 2>/dev/null || true)"
    if [ -n "$out" ] && [ "$out" != null ]; then echo "$out"; return 0; fi
    sleep 1
  done
  return 1
}

o1() {
  new_user; hold_seats 1 1; start_payment; pg_authorize approve
  req POST /api/payments/confirm "$(jq -nc --arg p "$PAY_ID" --arg t "$PG_TOKEN" --argjson a "$RES_AMOUNT" '{paymentId:$p,pgToken:$t,amount:$a}')" "$TOKEN"
  wait_reservation CONFIRMED || return 1
  echo "$PAY_ID" > "$RUN/o1-payment-id"   # O7이 같은 예매를 쓴다(check는 하위 셸)
  sleep 6   # notification 처리·span 내보내기
  local hold confirm s1 s2 want rc=0
  hold="$(log_trace reservation "reservation held" "$RES_ID")"
  confirm="$(log_trace payment "payment confirmed" "$PAY_ID")"
  echo "선점 trace $hold"; s1="$(trace_services "$hold")" || { echo "선점 trace 없음"; return 1; }; echo "  서비스: $s1"
  echo "승인 trace $confirm"; s2="$(trace_services "$confirm")" || { echo "승인 trace 없음"; return 1; }; echo "  서비스: $s2"
  # 선점: gateway → reservation(HTTP) → event-catalog(HTTP) → Kafka → payment(프로젝션)
  for want in reservation event-catalog payment; do grep -qw "$want" <<<"$s1" || { echo "선점 trace에 $want 없음"; rc=1; }; done
  # 승인: payment → mock-pg(HTTP) → Kafka → reservation → Kafka → notification
  for want in payment mock-pg reservation notification; do grep -qw "$want" <<<"$s2" || { echo "승인 trace에 $want 없음"; rc=1; }; done
  # 같은 trace가 로그에도 남는다(notification·reservation 로그의 trace_id)
  if grep -q "$confirm" <<<"$(kc -n seatline logs deploy/notification -c notification --since=5m)"; then
    echo "notification 로그에 같은 trace_id"
  else
    echo "notification 로그에 trace_id 없음"; rc=1
  fi
  return $rc
}

o2() {
  local rc=0 s m body
  declare -A want=(
    [user]="http_server_requests_seconds"
    [event-catalog]="http_server_requests_seconds kafka_consumer_events_total kafka_consumer_processing_seconds"
    [reservation]="http_server_requests_seconds reservation_holds_total reservation_confirmed_total reservation_cancelled_total outbox_pending outbox_publish_lag_seconds kafka_consumer_events_total"
    [payment]="http_server_requests_seconds payment_attempts_total payment_results_total payment_confirm_seconds payment_reconciled_total payment_refunds_total outbox_pending kafka_consumer_events_total"
    [mock-pg]="http_server_requests_seconds pg_confirm_total"
    [notification]="http_server_requests_seconds notification_sent_total notification_failed_total notification_dlq_total kafka_consumer_events_total"
    [expiry-worker]="http_server_requests_seconds expiry_requested_total"
    [analytics]="http_server_requests_seconds kafka_consumer_events_total"
  )
  for s in "${!want[@]}"; do
    body="$(kc -n seatline exec "deploy/$s" -c istio-proxy -- curl -s localhost:8080/metrics)"
    for m in ${want[$s]}; do
      if grep -q "^# TYPE $m " <<<"$body" || grep -q "^$m" <<<"$body"; then :; else echo "$s: $m 없음"; rc=1; fi
    done
    echo "$s: ${want[$s]}"
  done
  return $rc
}

o3() {
  local r
  r="$(proxy istio-system prometheus:9090 "/api/v1/query?query=kafka_consumergroup_lag")"
  jq -r '.data.result[] | "\(.metric.consumergroup) \(.metric.topic) p\(.metric.partition) lag=\(.value[1])"' <<<"$r" | sort -u | head -20
  for g in reservation-saga payment-projection notification-mailer analytics-sales; do
    jq -e --arg g "$g" '[.data.result[] | select(.metric.consumergroup==$g)] | length > 0' <<<"$r" >/dev/null || { echo "그룹 $g 값 없음"; return 1; }
  done
}

o4() { # 대시보드 4개의 모든 패널 쿼리가 Prometheus에서 값이 있다("No data" 없음). 예매가 몇 건 있은 뒤(O1 다음)
  local f expr n rc=0 q
  for f in "$REPO_ROOT"/deploy/platform/grafana/dashboards/seatline-*.json; do
    while IFS= read -r line; do
      # shellcheck disable=SC2016  # Grafana 변수 이름 그대로 치환
      expr="$(sed -e 's/\$__range/6h/g' -e 's/\$__rate_interval/5m/g' -e 's/\$__interval/1m/g' <<<"${line#*$'\t'}")"
      q="$(jq -rn --arg e "$expr" '$e|@uri')"
      n="$(proxy istio-system prometheus:9090 "/api/v1/query?query=$q" | jq '.data.result | length')"
      if [ "${n:-0}" -gt 0 ]; then echo "ok   $(basename "$f" .json) · ${line%%$'\t'*}"; else echo "NODATA $(basename "$f" .json) · ${line%%$'\t'*}: $expr"; rc=1; fi
    done < <(jq -r '.panels[] | select(.targets) | .title as $t | .targets[] | "\($t)\t\(.expr)"' "$f")
  done
  return $rc
}

o7() { # 한 예매(승인)의 trace_id로 6개 서비스 로그를 모두 찾는다
  local tid svc rc=0
  tid="$(log_trace payment "payment confirmed" "$O1_PAY_ID")"
  [ -n "$tid" ] && [ "$tid" != null ] || { echo "승인 trace_id 없음"; return 1; }
  echo "trace_id $tid"
  sleep 5
  for svc in payment mock-pg reservation notification analytics event-catalog; do   # -l app=: 레플리카 전부
    if grep -q "$tid" <<<"$(kc -n seatline logs -l "app=$svc" -c "$svc" --since=10m --tail=-1 --prefix=false)"; then echo "ok   $svc"; else echo "없음 $svc"; rc=1; fi
  done
  return $rc
}

check O1 "예매 1건: 선점·승인 trace가 HTTP·Kafka를 건너 이어짐" o1
check O2 "서비스별 /metrics 에 docs/observability.md 메트릭 이름" o2
check O3 "Prometheus kafka_consumergroup_lag 그룹별 값" o3
O1_PAY_ID="$(cat "$RUN/o1-payment-id" 2>/dev/null || true)"
check O4 "대시보드 4개 모든 패널 쿼리에 데이터(No data 없음)" o4
check O7 "승인 1건의 trace_id로 6개 서비스(payment·mock-pg·reservation·notification·analytics·event-catalog) 로그" o7
verify_done observability
