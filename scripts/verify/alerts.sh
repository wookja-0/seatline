#!/usr/bin/env bash
# O6: Mailpit 중지 상태로 확정 1건 → notification 재시도 후 DLQ → Grafana NotificationDLQ Firing
#   → Mailpit을 다시 띄우면 다음 평가 때 알림 메일. 끝으로 make dlq-replay로 놓친 확정 메일(M1)을 보낸다(N7과 같은 경로).
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init alerts
proxy() { kc get --raw "/api/v1/namespaces/$1/services/$2/proxy$3"; }
alert_state() { kc -n istio-system exec deploy/grafana -- wget -qO- http://localhost:3000/api/prometheus/grafana/api/v1/alerts 2>/dev/null | jq -r --arg a "$1" '[.data.alerts[] | select(.labels.alertname==$a) | .state] | first // "inactive"'; }
mail_count() { proxy data mailpit:8025 "/api/v1/search?query=$(jq -rn --arg q "$1" '$q|@uri')&limit=1" 2>/dev/null | jq -r '.messages_count // 0'; }

dlq_alert() {
  kc -n data scale deploy/mailpit --replicas=0 >/dev/null
  kc -n data wait --for=delete pod -l app=mailpit --timeout=60s >/dev/null 2>&1 || true
  echo "Mailpit 중지"
  new_user; hold_seats 1 1; start_payment; pg_authorize approve
  req POST /api/payments/confirm "$(jq -nc --arg p "$PAY_ID" --arg t "$PG_TOKEN" --argjson a "$RES_AMOUNT" '{paymentId:$p,pgToken:$t,amount:$a}')" "$TOKEN"
  expect "confirm" 200
  echo "$USER_EMAIL" > "$RUN/user-email"
  local st=""
  for _ in $(seq 1 40); do st="$(alert_state NotificationDLQ)"; echo "$(date +%T) NotificationDLQ $st"; { [ "$st" = firing ] || [ "$st" = Alerting ]; } && break; sleep 10; done
  { [ "$st" = firing ] || [ "$st" = Alerting ]; } || { kc -n data scale deploy/mailpit --replicas=1 >/dev/null; echo "NotificationDLQ가 firing이 아님($st)"; return 1; }
  kc -n data scale deploy/mailpit --replicas=1 >/dev/null
  kc -n data rollout status deploy/mailpit --timeout=120s >/dev/null
  echo "Mailpit 다시 띄움"
  for _ in $(seq 1 30); do [ "$(mail_count 'subject:NotificationDLQ')" -gt 0 ] && break; sleep 10; done
  [ "$(mail_count 'subject:NotificationDLQ')" -gt 0 ] || { echo "Mailpit에 NotificationDLQ 알림 메일 없음"; return 1; }
  echo "NotificationDLQ 알림 메일 도착"
  "$REPO_ROOT/scripts/ops/dlq-replay.sh"
  for _ in $(seq 1 20); do [ "$(mail_count "to:$USER_EMAIL")" -gt 0 ] && break; sleep 2; done
  echo "재처리 뒤 $USER_EMAIL 메일 $(mail_count "to:$USER_EMAIL")통"
  [ "$(mail_count "to:$USER_EMAIL")" = 1 ]
}

check O6 "Mailpit 중지 + 확정 1건 → DLQ → NotificationDLQ Firing → Mailpit 복구 뒤 알림 메일, dlq-replay로 M1 1통" dlq_alert
kc -n data scale deploy/mailpit --replicas=1 >/dev/null 2>&1 || true
verify_done alerts
