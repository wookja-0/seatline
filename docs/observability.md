# 관측성

예매 한 건은 HTTP와 Kafka를 거쳐도 trace 하나로 이어지고, 메트릭은 Prometheus, 로그는 stdout JSON으로 남습니다. 지표 이름·정의, 대시보드, 알림, 확인 방법은 아래 절에 정리했습니다.

## 구성

| 신호 | 경로 | 보는 곳 |
|---|---|---|
| 트레이스 | 서비스 OTel SDK → `otel-collector.observability:4317`(OTLP gRPC) → Jaeger(`jaeger-collector.istio-system:4317`) | Jaeger |
| Istio 트레이스 | Envoy → 같은 Collector(메시 설정 `extensionProviders` OTel, 샘플링 100%) | Jaeger |
| 메트릭 | 서비스 `/metrics` → Istio 메트릭 병합(sidecar `:15020/stats/prometheus`) → Prometheus | Grafana |
| Kafka 메트릭 | Strimzi `kafkaExporter`(컨슈머 lag, 토픽 오프셋) → Prometheus | Grafana |
| 로그 | stdout JSON | `kubectl logs`, `stern -n seatline .` |

- 파드 annotation: `prometheus.io/scrape: "true"`, `prometheus.io/port: "8080"`, `prometheus.io/path: "/metrics"`(Istio가 병합해 노출)
- 로그 필드: `ts`(KST RFC3339), `level`, `service`, `trace_id`, `span_id`, `msg`, 상황별 `reservation_id`, `payment_id`, `event_id`
- 로그 금지 항목: 비밀번호, 토큰, 카드 정보
- Kafka 컨슈머 로그: 반영한 이벤트마다 info 한 줄(`event_id`, 처리 대상 id), 중복 건은 제외. 소비 span 안에서 남기므로 trace_id가 생산자와 같음
- 범위 밖: Loki 같은 로그 저장소

## 서비스 메트릭

공통 메트릭:

- 모든 HTTP 서비스: `http_server_requests_seconds`(histogram, 라벨 `method`, `route`, `status`)
- 모든 컨슈머: `kafka_consumer_events_total{topic,result=ok|skipped_duplicate|error}`, `kafka_consumer_processing_seconds`

| 서비스 | 메트릭 | 종류 | 라벨 |
|---|---|---|---|
| queue | `queue_waiting` | gauge | `show_id` |
| queue | `queue_admitted_total` | counter | `show_id` |
| reservation | `reservation_holds_total` | counter | `result=ok\|seat_conflict\|active_hold\|admission_invalid` |
| reservation | `reservation_confirmed_total`, `reservation_cancelled_total` | counter | `reason`(취소만) |
| reservation | `reservation_confirmed_seats_total`, `reservation_confirmed_amount_total`, `reservation_refunded_seats_total`, `reservation_refunded_amount_total` | counter | (판매 좌석·금액 패널) |
| reservation | `outbox_pending` | gauge | |
| reservation | `outbox_publish_lag_seconds` | histogram | |
| payment | `payment_attempts_total` | counter | `method` |
| payment | `payment_results_total` | counter | `status=done\|failed\|expired`, `reason` |
| payment | `payment_confirm_seconds` | histogram | |
| payment | `payment_reconciled_total` | counter | `result` |
| payment | `payment_refunds_total` | counter | |
| mock-pg | `pg_confirm_total` | counter | `result=ok\|fail\|duplicate` |
| notification | `notification_sent_total` | counter | `mail_type` |
| notification | `notification_failed_total` | counter | `reason` |
| notification | `notification_dlq_total` | counter | |
| expiry-worker | `expiry_requested_total` | counter | |

## 비즈니스 지표 정의

analytics와 대시보드가 같은 정의를 씁니다.

| 지표 | 정의 |
|---|---|
| 판매 좌석 | CONFIRMED 예약 좌석 수 − 이후 REFUNDED 좌석 수 |
| 판매율 | 판매 좌석 / 전체 좌석 |
| 판매 금액 | CONFIRMED 금액 합 − 환불 금액 합 |
| 결제 시도 | `payment.ready` 건수 |
| 결제 성공률 | `payment.completed` / 결제 시도 |
| 거절 | `payment.failed` 중 `CARD_DECLINED`, `LIMIT_EXCEEDED`, `CONFIRM_FAILED`, `AMOUNT_MISMATCH` |
| 이탈 | `payment.failed` 중 `USER_CANCELED`, `EXPIRED` |
| Saga 실패율 | `reservation.cancelled`(PAYMENT_FAILED + EXPIRED) / `reservation.held` |
| 시간대별 예매 | 확정 시각 기준 1시간 버킷(KST) |

## 대시보드

`deploy/platform/grafana/dashboards/*.json`, ConfigMap으로 자동 로드합니다.

| 대시보드 | 패널 |
|---|---|
| `seatline-business` | 판매 좌석·금액, 결제 성공률, 이탈, 시간대별 예매, 현재 대기열·입장 속도 |
| `seatline-saga` | held·confirmed·cancelled 추이(사유별), Saga 실패율, outbox pending·지연, reconciler 처리 수, 환불 수 |
| `seatline-kafka` | 컨슈머 그룹별 lag, 토픽별 유입량, DLQ 유입 |
| `seatline-http` | 서비스별 RPS, 5xx 비율, p50·p95·p99(Istio 메트릭) |

## 알림

Grafana unified alerting, 규칙은 `deploy/platform/grafana/alerting/*.yaml`로 프로비저닝합니다.

| 이름 | 조건 | 지속 |
|---|---|---|
| `KafkaConsumerLagHigh` | 그룹별 lag > 500 | 2분 |
| `NotificationDLQ` | `increase(notification_dlq_total[5m]) > 0` | 즉시 |
| `Http5xxRateHigh` | 서비스별 5xx 비율 > 5% | 5분 |
| `OutboxBacklog` | `outbox_pending > 100` | 2분 |
| `SagaFailureRateHigh` | Saga 실패율 > 30% (최근 15분) | 5분 |

> [!NOTE]
> 연락처(contact point)는 이메일 → Mailpit(SMTP `mailpit.data.svc:1025`, 받는 사람 `ops@seatline.local`)입니다. 알림 메일도 Mailpit에서 확인합니다.

## 확인 방법

| ID | 내용 | 기대 |
|---|---|---|
| O1 | 예매 1건 후 Jaeger에서 `reservationId`로 검색 | web → reservation, payment → mock-pg(HTTP), reservation → Kafka → payment·notification(이벤트)이 같은 trace id |
| O2 | 각 서비스 `/metrics` | 위 표의 메트릭 이름이 존재 |
| O3 | Prometheus 쿼리 `kafka_consumergroup_lag` | 그룹별 값 존재 |
| O4 | 대시보드 4개 로드 | 패널에 "No data"가 없음(예매 몇 건 후) |
| O5 | notification 중지 + 이벤트 600건 | `KafkaConsumerLagHigh` 발생, Mailpit에 알림 메일 |
| O6 | Mailpit 중지 상태로 확정 1건 | 재시도 후 DLQ 유입, Grafana `NotificationDLQ` 상태 Firing(알림 메일은 Mailpit을 띄운 뒤 다음 평가 때 도착) |
| O7 | 로그에서 `trace_id`로 한 예매(승인)의 서비스 로그를 모두 찾기 | 6개 서비스(payment·mock-pg·reservation·notification·analytics·event-catalog) 로그가 같은 trace id. 컨슈머는 처리한 이벤트마다 `event_id`와 한 줄을 남김 |
