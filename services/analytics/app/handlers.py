"""이벤트 → 집계 테이블. inbox(processed_events)와 같은 트랜잭션으로 멱등(A4).
지표 정의는 docs/observability.md "비즈니스 지표 정의"."""

from collections import Counter

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.kst import hour_floor, now, parse

TOPICS = [
    "queue.admitted",
    "reservation.held",
    "reservation.confirmed",
    "reservation.cancelled",
    "payment.ready",
    "payment.completed",
    "payment.failed",
    "payment.refunded",
]
DECLINED = {"CARD_DECLINED", "LIMIT_EXCEEDED", "CONFIRM_FAILED", "AMOUNT_MISMATCH"}
ABANDONED = {"USER_CANCELED", "EXPIRED"}


async def handle(s: AsyncSession, env: dict) -> bool:
    """처리했으면 True, 이미 처리한 이벤트면 False. 호출자가 커밋한다."""
    r = await s.execute(text("INSERT INTO processed_events (id) VALUES (:id) ON CONFLICT DO NOTHING"), {"id": env["id"]})
    if r.rowcount == 0:
        return False
    d = env.get("data") or {}
    match env.get("type"):
        case "queue.admitted":
            await s.execute(
                text(
                    "INSERT INTO queue_admissions (show_id, count) VALUES (:s, 1) "
                    "ON CONFLICT (show_id) DO UPDATE SET count = queue_admissions.count + 1"
                ),
                {"s": d["showId"]},
            )
        case "reservation.held":
            await s.execute(
                text("INSERT INTO reservation_index VALUES (:r, :e, :s) ON CONFLICT DO NOTHING"),
                {"r": d["reservationId"], "e": d["eventId"], "s": d["showId"]},
            )
            await s.execute(
                text("UPDATE payment_attempts SET event_id = :e, show_id = :s WHERE reservation_id = :r AND event_id IS NULL"),
                {"r": d["reservationId"], "e": d["eventId"], "s": d["showId"]},
            )
        case "reservation.confirmed":
            await on_confirmed(s, d)
        case "reservation.cancelled":
            if d.get("reason") == "REFUNDED":
                # 판매 좌석·금액에서 환불분을 뺀다(cancelled_at 이 있으면 집계 제외)
                await s.execute(
                    text("UPDATE sales SET cancelled_at = :t WHERE reservation_id = :r AND cancelled_at IS NULL"),
                    {"t": parse(d["cancelledAt"]), "r": d["reservationId"]},
                )
        case "payment.ready":
            await s.execute(
                text(
                    "INSERT INTO payment_attempts (payment_id, reservation_id, event_id, show_id, status, created_at) "
                    "SELECT :p, :r, i.event_id, i.show_id, 'READY', :t "
                    "FROM (SELECT 1) x LEFT JOIN reservation_index i ON i.reservation_id = :r "
                    "ON CONFLICT (payment_id) DO NOTHING"
                ),
                {"p": d["paymentId"], "r": d["reservationId"], "t": parse(env["time"])},
            )
        case "payment.completed":
            await finish(s, d, "DONE", None, env)
        case "payment.failed":
            await finish(s, d, "FAILED", d.get("reason"), env)
        case "payment.refunded":
            pass  # 판매 집계는 reservation.cancelled(REFUNDED)로 처리
    return True


async def on_confirmed(s: AsyncSession, d: dict) -> None:
    seats = d.get("seats") or []
    grades = dict(Counter(x["grade"] for x in seats))
    at = parse(d["confirmedAt"])
    r = await s.execute(
        text(
            "INSERT INTO sales (reservation_id, event_id, show_id, amount, grade_counts, confirmed_at) "
            "VALUES (:r, :e, :s, :a, CAST(:g AS jsonb), :t) ON CONFLICT DO NOTHING"
        ),
        {"r": d["reservationId"], "e": d["eventId"], "s": d["showId"], "a": d["amount"], "g": _json(grades), "t": at},
    )
    if r.rowcount:
        # 시간대별 예매: 확정 시각 기준 1시간 버킷(KST), 매수(A2)
        await s.execute(
            text(
                "INSERT INTO hourly_sales (event_id, hour_start, count) VALUES (:e, :h, :n) "
                "ON CONFLICT (event_id, hour_start) DO UPDATE SET count = hourly_sales.count + :n"
            ),
            {"e": d["eventId"], "h": hour_floor(at), "n": len(seats)},
        )


async def finish(s: AsyncSession, d: dict, status: str, reason: str | None, env: dict) -> None:
    """결제 결과. ready가 늦게 와도 결과가 남도록 없으면 만든다(토픽 간 순서 보장 없음)."""
    await s.execute(
        text(
            "INSERT INTO payment_attempts (payment_id, reservation_id, event_id, show_id, status, reason, created_at, finished_at) "
            "SELECT :p, :r, i.event_id, i.show_id, :st, :rs, :t, :t "
            "FROM (SELECT 1) x LEFT JOIN reservation_index i ON i.reservation_id = :r "
            "ON CONFLICT (payment_id) DO UPDATE SET status = :st, reason = :rs, finished_at = :t"
        ),
        {"p": d["paymentId"], "r": d["reservationId"], "st": status, "rs": reason, "t": parse(env["time"])},
    )


def _json(v) -> str:
    import json

    return json.dumps(v)


__all__ = ["TOPICS", "DECLINED", "ABANDONED", "handle", "now"]
