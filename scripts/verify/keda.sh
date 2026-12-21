#!/usr/bin/env bash
# GitOps·KEDA 설치 뒤: O5 lag 알림, G4·N12 KEDA 확장 → 축소와 메일 중복·누락 0 (docs/operations.md KEDA, docs/notification.md N12)
#   notification을 KEDA paused-replicas=0으로 멈춤 → 확정 600건 이상(BURST_N=800 VU)(scripts/ops/burst-confirmed.sh) → lag > 500 2분 → Grafana 알림 메일
#   → 재개 → 레플리카 증가 → lag 0 → 축소. 10–15분 걸린다.
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init keda
kc -n seatline get scaledobject notification >/dev/null 2>&1 || die "ScaledObject notification 없음(make gitops-up 먼저)"
proxy() { kc get --raw "/api/v1/namespaces/$1/services/$2/proxy$3"; }
lag() { proxy istio-system prometheus:9090 "/api/v1/query?query=sum(kafka_consumergroup_lag%7Bconsumergroup%3D%22notification-mailer%22%7D)" | jq -r '.data.result[0].value[1] // "0"' | cut -d. -f1; }
replicas() { kc -n seatline get deploy notification -o jsonpath='{.status.replicas}'; }
alert_state() { kc -n istio-system exec deploy/grafana -- wget -qO- http://localhost:3000/api/prometheus/grafana/api/v1/alerts 2>/dev/null | jq -r --arg a "$1" '[.data.alerts[] | select(.labels.alertname==$a) | .state] | first // "inactive"'; }
mail_count() { proxy data mailpit:8025 "/api/v1/search?query=$(jq -rn --arg q "$1" '$q|@uri')&limit=1" | jq -r '.messages_count // .total // 0'; }
EV="${EVENT_ID:-$(curl -s "$BASE_URL/api/events?status=OPEN&size=50" | jq -r '[.items[] | select(.featured|not)][0].id')}"

pause_burst_alert() { # O5
  kc -n seatline annotate scaledobject notification autoscaling.keda.sh/paused-replicas=0 --overwrite >/dev/null
  for _ in $(seq 1 60); do [ "$(replicas)" = 0 ] && break; sleep 2; done
  echo "notification 레플리카 $(replicas)(일시정지)"
  N="${BURST_N:-800}" EVENT_ID="$EV" "$REPO_ROOT/scripts/ops/burst-confirmed.sh"   # 좌석 경합으로 VU의 약 80%만 확정 → 600건 넘게
  cp "$(cat "$ARTIFACTS/ops/last-burst")/run-id" "$RUN/run-id"; cp "$(cat "$ARTIFACTS/ops/last-burst")/confirmed.txt" "$RUN/confirmed.txt"
  local st l
  for _ in $(seq 1 60); do l="$(lag)"; st="$(alert_state KafkaConsumerLagHigh)"; echo "$(date +%T) lag $l 알림 $st"; [ "$st" = firing ] || [ "$st" = Alerting ] && break; sleep 10; done
  [ "$st" = firing ] || [ "$st" = Alerting ] || { echo "KafkaConsumerLagHigh가 firing이 아님($st)"; return 1; }
  for _ in $(seq 1 30); do [ "$(mail_count 'subject:KafkaConsumerLagHigh')" -gt 0 ] && break; sleep 10; done
  [ "$(mail_count 'subject:KafkaConsumerLagHigh')" -gt 0 ] || { echo "Mailpit에 알림 메일 없음"; return 1; }
  echo "Mailpit 알림 메일 $(mail_count 'subject:KafkaConsumerLagHigh')통(to ops@seatline.local)"
}

scale_out_in() { # G4
  kc -n seatline annotate scaledobject notification autoscaling.keda.sh/paused-replicas- >/dev/null
  local max=0 r l
  for _ in $(seq 1 90); do r="$(replicas)"; l="$(lag)"; [ "${r:-0}" -gt "$max" ] && max="$r"; echo "$(date +%T) 레플리카 $r lag $l"; [ "${l:-1}" -le 0 ] && [ "$max" -gt 1 ] && break; sleep 10; done
  echo "최대 레플리카 $max" | tee "$RUN/max-replicas"
  [ "$max" -gt 1 ] || { echo "확장되지 않음"; return 1; }
  [ "$(lag)" -le 0 ] || { echo "lag이 0이 되지 않음"; return 1; }   # exporter가 수집 시점 차이로 -1·-2를 낼 수 있다
  for _ in $(seq 1 60); do [ "$(replicas)" = 1 ] && break; sleep 10; done
  echo "축소 후 레플리카 $(replicas)"
  [ "$(replicas)" = 1 ]
}

mails_once() { # N12: 확정 1건당 M1 메일 1통(중복·누락 0)
  local run c sent box dup
  run="$(cat "$RUN/run-id")"; c="$(cat "$RUN/confirmed.txt")"
  sent="$(kc -n data exec postgres-0 -- psql -U postgres -d notification_db -tAc "select count(*) from sent_mails where mail_type='M1' and to_email like 'load+$run-%'")"
  box="$(mail_count "to:load+$run")"
  dup="$(kc -n data exec postgres-0 -- psql -U postgres -d reservation_db -tAc "select count(*) from reservations r where r.status='CONFIRMED' and r.confirmed_at > now() - interval '1 hour'" )"
  echo "확정 $c건 / sent_mails M1 $sent / Mailpit $box통 (최근 1시간 CONFIRMED $dup)"
  [ "$sent" = "$c" ] && [ "$box" = "$c" ]
}

check O5 "notification 중지 + 확정 약 600건 → KafkaConsumerLagHigh firing, Mailpit 알림 메일" pause_burst_alert
check G4 "KEDA: lag으로 notification 확장 → lag 0 → 1로 축소" scale_out_in
check N12 "부하 뒤 확정 1건당 M1 메일 1통(sent_mails = Mailpit = 확정 수)" mails_once
kc -n seatline annotate scaledobject notification autoscaling.keda.sh/paused-replicas- >/dev/null 2>&1 || true
verify_done keda
