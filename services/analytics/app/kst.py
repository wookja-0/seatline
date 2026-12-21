"""KST(+09:00) RFC3339 표기(docs/conventions.md)."""

from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))


def now() -> datetime:
    return datetime.now(KST)


def fmt(d: datetime) -> str:
    return d.astimezone(KST).replace(microsecond=0).isoformat()


def parse(s: str) -> datetime:
    return datetime.fromisoformat(s).astimezone(KST)


def hour_floor(d: datetime) -> datetime:
    return d.astimezone(KST).replace(minute=0, second=0, microsecond=0)
