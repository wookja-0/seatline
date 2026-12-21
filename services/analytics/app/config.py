import os
import sys
from dataclasses import dataclass

from app.log import logger


@dataclass(frozen=True)
class Config:
    service: str
    database_url: str
    kafka_brokers: list[str]
    user_jwks_url: str
    catalog_url: str
    port: int


def async_url(url: str) -> str:
    """postgresql://… → postgresql+asyncpg://… (sslmode 파라미터는 asyncpg가 모른다)"""
    base = url.split("?")[0]
    return base.replace("postgresql://", "postgresql+asyncpg://", 1).replace("postgres://", "postgresql+asyncpg://", 1)


def load(env: dict[str, str] | None = None) -> Config:
    """필수 값이 없으면 이름을 로그로 남기고 종료(CF2)"""
    env = dict(os.environ) if env is None else env
    required = ["SERVICE_NAME", "DATABASE_URL", "KAFKA_BROKERS", "USER_JWKS_URL"]
    missing = [k for k in required if not env.get(k)]
    if missing:
        logger.error(f"필수 환경변수 누락: {', '.join(missing)}", extra={"missing": missing})
        sys.exit(1)
    return Config(
        service=env["SERVICE_NAME"],
        database_url=env["DATABASE_URL"],
        kafka_brokers=[b.strip() for b in env["KAFKA_BROKERS"].split(",")],
        user_jwks_url=env["USER_JWKS_URL"],
        catalog_url=env.get("CATALOG_URL", "http://event-catalog.seatline:8080").rstrip("/"),
        port=int(env.get("PORT", "8080")),
    )
