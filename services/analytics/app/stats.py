"""판매 현황 조회(docs/api.md "analytics", 지표 정의 docs/observability.md)."""

from datetime import timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.handlers import ABANDONED, DECLINED
from app.kst import fmt, hour_floor, now, parse


def _rate(a: int, b: int) -> float:
    return round(a / b, 4) if b else 0.0


async def sales(s: AsyncSession, event: dict) -> dict:
    """event: catalog 공연 상세(GET /api/events/{id})"""
    eid = event["id"]
    rows = (
        await s.execute(
            text("SELECT show_id::text, amount, grade_counts FROM sales WHERE event_id = :e AND cancelled_at IS NULL"),
            {"e": eid},
        )
    ).all()
    by_show: dict[str, dict] = {}
    grade_sold = {"VIP": 0, "R": 0, "S": 0}
    for show_id, amount, gc in rows:
        x = by_show.setdefault(show_id, {"sold": 0, "revenue": 0})
        n = sum(gc.values())
        x["sold"] += n
        x["revenue"] += amount
        for g, c in gc.items():
            grade_sold[g] = grade_sold.get(g, 0) + c
    att = (await s.execute(text("SELECT show_id::text, status, reason FROM payment_attempts WHERE event_id = :e"), {"e": eid})).all()
    attempts = len(att)
    completed = sum(1 for _, st, _ in att if st == "DONE")
    declined = sum(1 for _, st, r in att if st == "FAILED" and r in DECLINED)
    abandoned = sum(1 for _, st, r in att if st == "FAILED" and r in ABANDONED)
    fails_by_show: dict[str, int] = {}
    for show_id, st, _ in att:
        if st == "FAILED" and show_id:
            fails_by_show[show_id] = fails_by_show.get(show_id, 0) + 1

    capacity = 0
    grade_cap = {"VIP": 0, "R": 0, "S": 0}
    shows = []
    for sh in event.get("shows", []):
        total = sum(sh["total"].values())
        capacity += total
        for g, c in sh["total"].items():
            grade_cap[g] = grade_cap.get(g, 0) + c
        x = by_show.get(sh["id"], {"sold": 0, "revenue": 0})
        shows.append(
            {
                "showId": sh["id"],
                "startsAt": sh["startsAt"],
                "sold": x["sold"],
                "left": sum(sh["left"].values()),
                "rate": _rate(x["sold"], total),
                "revenue": x["revenue"],
                "paymentFailures": fails_by_show.get(sh["id"], 0),
            }
        )
    sold = sum(x["sold"] for x in by_show.values())
    return {
        "asOf": fmt(now()),
        "sold": sold,
        "capacity": capacity,
        "soldRate": _rate(sold, capacity),
        "revenue": sum(x["revenue"] for x in by_show.values()),
        "payment": {
            "attempts": attempts,
            "completed": completed,
            "declined": declined,
            "abandoned": abandoned,
            "successRate": _rate(completed, attempts),
        },
        "grades": [
            {
                "grade": g,
                "sold": grade_sold.get(g, 0),
                "capacity": grade_cap[g],
                "rate": _rate(grade_sold.get(g, 0), grade_cap[g]),
            }
            for g in ("VIP", "R", "S")
        ],
        "shows": shows,
    }


async def hourly(s: AsyncSession, event_id: str, open_at: str) -> dict:
    """오픈 시각부터 1시간 단위(KST), 최대 24개. hour는 "20" 처럼 KST 시(時)."""
    start = hour_floor(parse(open_at))
    end = min(start + timedelta(hours=24), hour_floor(now()) + timedelta(hours=1))
    rows = dict(
        (
            await s.execute(
                text("SELECT hour_start, count FROM hourly_sales WHERE event_id = :e AND hour_start >= :a AND hour_start < :b"),
                {"e": event_id, "a": start, "b": start + timedelta(hours=24)},
            )
        ).all()
    )
    counts = {hour_floor(k): v for k, v in rows.items()}
    buckets = []
    h = start
    while h < end and len(buckets) < 24:
        buckets.append({"hour": f"{h.hour:02d}", "count": counts.get(h, 0)})
        h += timedelta(hours=1)
    return {"openAt": open_at, "buckets": buckets}


async def top_shows(s: AsyncSession, titles: dict[str, str], limit: int = 10) -> dict:
    rows = (
        await s.execute(
            text(
                "SELECT event_id::text, sum((SELECT sum(value::int) FROM jsonb_each_text(grade_counts))) AS sold "
                "FROM sales WHERE cancelled_at IS NULL GROUP BY event_id ORDER BY sold DESC LIMIT :n"
            ),
            {"n": limit},
        )
    ).all()
    return {"items": [{"eventId": e, "title": titles.get(e, ""), "sold": int(n or 0)} for e, n in rows]}
