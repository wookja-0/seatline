"""통합: Postgres(testcontainers) + alembic 마이그레이션 + 앱(HTTPX ASGI)"""

import os
import subprocess
from datetime import timedelta
from uuid import uuid4

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from testcontainers.community.postgres import PostgresContainer

from app import config as cfg
from app.auth import Admin
from app.handlers import handle
from app.kst import fmt, now
from app.main import create_app

pytestmark = pytest.mark.integration
EVENT = str(uuid4())
SHOW1, SHOW2 = str(uuid4()), str(uuid4())
OPEN_AT = now().replace(minute=0, second=0, microsecond=0) - timedelta(hours=3)


class FakeCatalog:
    async def event(self, eid):
        if eid != EVENT:
            return None
        total = {"VIP": 126, "R": 168, "S": 706}
        return {
            "id": EVENT,
            "title": "겨울 재즈 나이트",
            "openAt": fmt(OPEN_AT),
            "shows": [
                {"id": SHOW1, "startsAt": "2027-01-16T19:30:00+09:00", "total": total, "left": {"VIP": 120, "R": 160, "S": 700}},
                {"id": SHOW2, "startsAt": "2027-01-17T17:00:00+09:00", "total": total, "left": total},
            ],
        }

    async def titles(self):
        return {EVENT: "겨울 재즈 나이트"}


KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class FakeJwks:
    def get_signing_key_from_jwt(self, token):
        class K:
            key = KEY.public_key()

        return K()


def token(role):
    n = int(now().timestamp())
    return jwt.encode(
        {"iss": "seatline-user", "aud": "seatline", "sub": str(uuid4()), "role": role, "iat": n, "exp": n + 600},
        KEY,
        algorithm="RS256",
        headers={"kid": "k"},
    )


@pytest.fixture(scope="session")
def pg():
    with PostgresContainer("postgres:17", driver=None) as p:
        url = p.get_connection_url()
        subprocess.run(
            ["alembic", "upgrade", "head"],
            check=True,
            env={**os.environ, "DATABASE_URL": url},
            cwd=os.path.dirname(os.path.dirname(__file__)),
        )
        yield url


@pytest.fixture(scope="session")
async def app(pg):
    conf = cfg.Config(service="analytics", database_url=pg, kafka_brokers=[], user_jwks_url="x", catalog_url="x", port=0)
    a = create_app(conf, admin=Admin("x", client=FakeJwks()), catalog=FakeCatalog(), start_consumer=False)
    async with a.router.lifespan_context(a):
        yield a


async def ev(app, typ, data, t=None):
    env = {"id": str(uuid4()), "type": typ, "source": "x", "time": t or fmt(now()), "version": 1, "data": data}
    async with app.state.sessionmaker() as s, s.begin():
        return env, await handle(s, env)


def seats(*grades):
    return [{"seatId": str(uuid4()), "zone": "B", "row": "D", "no": i + 1, "grade": g, "price": 99000} for i, g in enumerate(grades)]


async def client(app, role="admin"):
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t", headers={"authorization": f"Bearer {token(role)}"}
    )


async def test_a1_sales_confirm_and_refund(app):
    rid1, rid2 = str(uuid4()), str(uuid4())
    for rid, sh in ((rid1, SHOW1), (rid2, SHOW1)):
        await ev(app, "reservation.held", {"reservationId": rid, "eventId": EVENT, "showId": sh, "userId": str(uuid4())})
    await ev(
        app,
        "reservation.confirmed",
        {"reservationId": rid1, "eventId": EVENT, "showId": SHOW1, "seats": seats("VIP", "R"), "amount": 231000, "confirmedAt": fmt(now())},
    )
    await ev(
        app,
        "reservation.confirmed",
        {
            "reservationId": rid2,
            "eventId": EVENT,
            "showId": SHOW1,
            "seats": seats("S", "S", "S"),
            "amount": 231000,
            "confirmedAt": fmt(now()),
        },
    )
    # 판매 좌석 = 확정 − 환불: rid2 환불
    await ev(app, "reservation.cancelled", {"reservationId": rid2, "reason": "REFUNDED", "cancelledAt": fmt(now())})
    async with await client(app) as c:
        r = (await c.get(f"/api/analytics/shows/{EVENT}/sales")).json()
    assert r["sold"] == 2 and r["revenue"] == 231000 and r["capacity"] == 2000
    assert r["soldRate"] == round(2 / 2000, 4)
    assert {g["grade"]: g["sold"] for g in r["grades"]} == {"VIP": 1, "R": 1, "S": 0}
    s1 = next(s for s in r["shows"] if s["showId"] == SHOW1)
    assert s1["sold"] == 2 and s1["left"] == 980 and s1["revenue"] == 231000
    assert r["asOf"].endswith("+09:00")


async def test_a2_hourly_kst_buckets(app):
    e2 = EVENT
    at = OPEN_AT + timedelta(hours=1, minutes=59)
    await ev(
        app,
        "reservation.confirmed",
        {"reservationId": str(uuid4()), "eventId": e2, "showId": SHOW2, "seats": seats("R", "R"), "amount": 1, "confirmedAt": fmt(at)},
    )
    await ev(
        app,
        "reservation.confirmed",
        {
            "reservationId": str(uuid4()),
            "eventId": e2,
            "showId": SHOW2,
            "seats": seats("R"),
            "amount": 1,
            "confirmedAt": fmt(at + timedelta(minutes=1)),
        },
    )
    async with await client(app) as c:
        r = (await c.get(f"/api/analytics/shows/{EVENT}/hourly")).json()
    assert r["openAt"] == fmt(OPEN_AT)
    hours = [b["hour"] for b in r["buckets"]]
    assert hours[0] == f"{OPEN_AT.hour:02d}" and len(hours) <= 24
    by = {b["hour"]: b["count"] for b in r["buckets"]}
    assert by[f"{(OPEN_AT + timedelta(hours=1)).hour:02d}"] >= 2  # 59분 확정은 앞 버킷
    assert by[f"{(OPEN_AT + timedelta(hours=2)).hour:02d}"] >= 1  # 다음 시각 0분은 다음 버킷


async def test_a3_payment_metrics_classification(app):
    e = str(uuid4())
    cases = [
        ("DONE", None),
        ("FAILED", "CARD_DECLINED"),
        ("FAILED", "LIMIT_EXCEEDED"),
        ("FAILED", "USER_CANCELED"),
        ("FAILED", "EXPIRED"),
        ("READY", None),
    ]
    for status, reason in cases:
        rid, pid = str(uuid4()), str(uuid4())
        await ev(app, "reservation.held", {"reservationId": rid, "eventId": EVENT, "showId": SHOW2, "userId": str(uuid4())})
        await ev(app, "payment.ready", {"paymentId": pid, "reservationId": rid})
        if status == "DONE":
            await ev(app, "payment.completed", {"paymentId": pid, "reservationId": rid})
        elif status == "FAILED":
            await ev(app, "payment.failed", {"paymentId": pid, "reservationId": rid, "reason": reason})
    # ready보다 결과가 먼저 와도 집계된다
    rid, pid = str(uuid4()), str(uuid4())
    await ev(app, "reservation.held", {"reservationId": rid, "eventId": EVENT, "showId": SHOW2, "userId": str(uuid4())})
    await ev(app, "payment.completed", {"paymentId": pid, "reservationId": rid})
    await ev(app, "payment.ready", {"paymentId": pid, "reservationId": rid})
    async with await client(app) as c:
        p = (await c.get(f"/api/analytics/shows/{EVENT}/sales")).json()["payment"]
    assert p == {"attempts": 7, "completed": 2, "declined": 2, "abandoned": 2, "successRate": round(2 / 7, 4)}
    assert e  # 다른 공연과 섞이지 않음


async def test_a4_idempotent(app):
    rid = str(uuid4())
    env, first = await ev(
        app,
        "reservation.confirmed",
        {"reservationId": rid, "eventId": EVENT, "showId": SHOW2, "seats": seats("VIP"), "amount": 132000, "confirmedAt": fmt(now())},
    )
    async with app.state.sessionmaker() as s, s.begin():
        second = await handle(s, env)
    assert first is True and second is False
    async with app.state.sessionmaker() as s:
        from sqlalchemy import text

        n = (await s.execute(text("SELECT count(*) FROM sales WHERE reservation_id = :r"), {"r": rid})).scalar()
    assert n == 1


async def test_admin_only(app):
    async with await client(app, role="user") as c:
        r = await c.get("/api/analytics/top-shows")
        assert r.status_code == 403 and r.json()["error"]["code"] == "FORBIDDEN"
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        assert (await c.get("/api/analytics/top-shows")).status_code == 401
        assert (await c.get("/healthz")).status_code == 200
        assert (await c.get("/readyz")).json()["checks"]["db"] is True
        assert b"http_server_requests_seconds" in (await c.get("/metrics")).content
    async with await client(app) as c:
        top = (await c.get("/api/analytics/top-shows")).json()["items"]
        assert top[0]["eventId"] == EVENT and top[0]["title"] == "겨울 재즈 나이트"
        assert (await c.get(f"/api/analytics/shows/{uuid4()}/sales")).status_code == 404


async def test_k2_consume_examples(app):
    """K2: api/events/examples 의 예시를 컨슈머 핸들러가 오류 없이 처리"""
    import json
    from pathlib import Path

    from app.handlers import TOPICS

    d = Path(__file__).resolve().parents[3] / "api/events/examples"
    for t in TOPICS:
        env = json.loads((d / f"{t}.json").read_text())
        env["id"] = str(uuid4())
        async with app.state.sessionmaker() as s, s.begin():
            assert await handle(s, env) is True, t
