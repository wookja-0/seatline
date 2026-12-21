from datetime import datetime

import pytest

from app import config
from app.kst import KST, fmt, hour_floor, parse


def test_cf2_missing_env_exits():
    with pytest.raises(SystemExit):
        config.load({"SERVICE_NAME": "analytics"})
    c = config.load(
        {"SERVICE_NAME": "a", "DATABASE_URL": "postgresql://u:p@h/db?sslmode=disable", "KAFKA_BROKERS": "a:1,b:2", "USER_JWKS_URL": "x"}
    )
    assert c.kafka_brokers == ["a:1", "b:2"]
    assert config.async_url(c.database_url) == "postgresql+asyncpg://u:p@h/db"


def test_kst_format_and_bucket():
    d = parse("2026-12-18T05:47:10Z")
    assert fmt(d) == "2026-12-18T14:47:10+09:00"
    assert hour_floor(d) == datetime(2026, 12, 18, 14, tzinfo=KST)
