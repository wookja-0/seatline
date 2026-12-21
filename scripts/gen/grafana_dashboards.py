"""deploy/platform/grafana/dashboards/*.json 생성(docs/observability.md "대시보드"). 바꾸면 다시 실행해 커밋한다.
python3 scripts/gen/grafana_dashboards.py"""

import json
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "deploy/platform/grafana/dashboards"
DS = {"type": "prometheus", "uid": "prometheus"}
_id = 0


def panel(title, exprs, kind="timeseries", w=12, h=8, unit=None, legend=None, instant=False):
    global _id
    _id += 1
    p = {"id": _id, "title": title, "type": kind, "datasource": DS, "gridPos": {"h": h, "w": w, "x": 0, "y": 0},
         "targets": [{"refId": chr(65 + i), "datasource": DS, "expr": e, "legendFormat": (legend[i] if legend else ""), "instant": instant,
                      "range": not instant} for i, e in enumerate(exprs)],
         "fieldConfig": {"defaults": {"unit": unit or "short", "noValue": "0"}, "overrides": []},
         "options": {}}
    if kind == "stat":
        p["options"] = {"reduceOptions": {"calcs": ["lastNotNull"], "values": False}, "colorMode": "value", "graphMode": "none"}
        # 기본 임계값(80 넘으면 빨강) 대신 고정 색: 금액·건수가 크다고 경고처럼 보이지 않게
        p["fieldConfig"]["defaults"]["color"] = {"mode": "fixed", "fixedColor": "green"}
    if kind == "bars":  # 시간 축 막대(barchart는 시각 라벨이 겹친다)
        p["type"] = "timeseries"
        p["fieldConfig"]["defaults"]["custom"] = {"drawStyle": "bars", "fillOpacity": 80, "lineWidth": 1}
    return p


def layout(panels):
    x = y = rowh = 0
    for p in panels:
        w, h = p["gridPos"]["w"], p["gridPos"]["h"]
        if x + w > 24:
            x, y = 0, y + rowh
            rowh = 0
        p["gridPos"].update(x=x, y=y)
        x += w
        rowh = max(rowh, h)
    return panels


def dash(uid, title, panels):
    return {"uid": uid, "title": title, "tags": ["seatline"], "timezone": "Asia/Seoul", "schemaVersion": 39, "version": 1,
            "refresh": "30s", "time": {"from": "now-6h", "to": "now"}, "panels": layout(panels)}


R = "$__range"
boards = {
    "seatline-business": dash("seatline-business", "seatline · 비즈니스", [
        # increase()는 구간 끝을 보간해 소수가 나오므로 반올림한다
        panel("판매 좌석", [f"round(sum(increase(reservation_confirmed_seats_total[{R}])) - sum(increase(reservation_refunded_seats_total[{R}])))"], "stat", 6, 5),
        panel("판매 금액", [f"round(sum(increase(reservation_confirmed_amount_total[{R}])) - sum(increase(reservation_refunded_amount_total[{R}])))"], "stat", 6, 5, "currencyKRW"),
        panel("결제 성공률", [f'sum(increase(payment_results_total{{status="done"}}[{R}])) / clamp_min(sum(increase(payment_attempts_total[{R}])), 1)'], "stat", 6, 5, "percentunit"),
        panel("결제창 이탈(USER_CANCELED·EXPIRED)", [f'round(sum(increase(payment_results_total{{reason=~"USER_CANCELED|EXPIRED"}}[{R}])))'], "stat", 6, 5),
        panel("시간대별 예매(좌석, 1시간)", ["round(sum(increase(reservation_confirmed_seats_total[1h])))"], "bars", 12, 8, legend=["좌석"]),
        panel("현재 대기열 · 입장 속도", ["sum(queue_waiting)", "sum(rate(queue_admitted_total[1m]))"], "timeseries", 12, 8, legend=["대기", "입장/초"]),
    ]),
    "seatline-saga": dash("seatline-saga", "seatline · 예매 Saga", [
        panel("held · confirmed · cancelled(사유별)", ['sum(rate(reservation_holds_total{result="ok"}[5m]))', "sum(rate(reservation_confirmed_total[5m]))",
                                                     "sum by (reason) (rate(reservation_cancelled_total[5m]))"], "timeseries", 12, 8, legend=["held", "confirmed", "cancelled {{reason}}"]),
        panel("Saga 실패율(15분)", ['sum(increase(reservation_cancelled_total{reason=~"PAYMENT_FAILED|EXPIRED"}[15m])) / clamp_min(sum(increase(reservation_holds_total{result="ok"}[15m])), 1)'],
              "timeseries", 12, 8, "percentunit", ["실패율"]),
        panel("outbox pending", ["sum by (app) (outbox_pending)"], "timeseries", 8, 8, legend=["{{app}}"]),
        panel("outbox 발행 지연 p95", ["histogram_quantile(0.95, sum by (le, app) (rate(outbox_publish_lag_seconds_bucket[5m])))"], "timeseries", 8, 8, "s", ["{{app}}"]),
        panel("reconciler · 환불", ["sum by (result) (increase(payment_reconciled_total[1h]))", "sum(increase(payment_refunds_total[1h]))"], "timeseries", 8, 8,
              legend=["reconcile {{result}}", "환불"]),
    ]),
    "seatline-kafka": dash("seatline-kafka", "seatline · Kafka", [
        panel("컨슈머 그룹별 lag", ["sum by (consumergroup) (kafka_consumergroup_lag)"], "timeseries", 12, 8, legend=["{{consumergroup}}"]),
        panel("토픽별 유입량", ['sum by (topic) (rate(kafka_topic_partition_current_offset{topic!~"__.*"}[5m]))'], "timeseries", 12, 8, "ops", ["{{topic}}"]),
        panel("DLQ 유입", ["sum(increase(notification_dlq_total[1h]))", 'sum(rate(kafka_topic_partition_current_offset{topic="notification.dlq"}[5m]))'], "timeseries", 12, 8,
              legend=["notification_dlq_total", "notification.dlq offset"]),
        panel("컨슈머 처리 결과", ["sum by (app, result) (rate(kafka_consumer_events_total[5m]))"], "timeseries", 12, 8, "ops", ["{{app}} {{result}}"]),
    ]),
    "seatline-http": dash("seatline-http", "seatline · HTTP(Istio)", [
        panel("서비스별 RPS", ['sum by (destination_workload) (rate(istio_requests_total{reporter="destination",destination_workload_namespace="seatline"}[5m]))'],
              "timeseries", 12, 8, "reqps", ["{{destination_workload}}"]),
        # 5xx가 없으면 시계열이 없어 "No data"가 되므로 전체 요청 × 0 으로 0을 채운다(O4)
        panel("서비스별 5xx 비율", ['(sum by (destination_workload) (rate(istio_requests_total{reporter="destination",destination_workload_namespace="seatline",response_code=~"5.."}[5m])) '
                                  'or 0 * sum by (destination_workload) (rate(istio_requests_total{reporter="destination",destination_workload_namespace="seatline"}[5m]))) / '
                                  'clamp_min(sum by (destination_workload) (rate(istio_requests_total{reporter="destination",destination_workload_namespace="seatline"}[5m])), 0.001)'],
              "timeseries", 12, 8, "percentunit", ["{{destination_workload}}"]),
        *[panel(f"지연 p{q}", [f'histogram_quantile(0.{q}, sum by (le, destination_workload) (rate(istio_request_duration_milliseconds_bucket{{reporter="destination",destination_workload_namespace="seatline"}}[5m])))'],
                "timeseries", 8, 8, "ms", ["{{destination_workload}}"]) for q in (50, 95, 99)],
    ]),
}
for name, d in boards.items():
    (OUT / f"{name}.json").write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n")
print("written", sorted(boards))
