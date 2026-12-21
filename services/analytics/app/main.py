"""analytics: 공연별 판매 현황, 시간대별 예매, 결제 지표(admin API)."""

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Response
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import config as cfg
from app import consumer, errors, stats
from app.auth import Admin
from app.catalog import Catalog
from app.errors import ApiError
from app.metrics import HttpMetrics, render


def setup_tracing(service: str) -> None:
    if not os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT") or os.environ.get("OTEL_SDK_DISABLED") == "true":
        return
    from opentelemetry import trace
    from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    tp = TracerProvider(resource=Resource.create({"service.name": service}))
    tp.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(insecure=True)))
    trace.set_tracer_provider(tp)


def create_app(conf: cfg.Config, admin: Admin | None = None, catalog: Catalog | None = None, start_consumer: bool = True) -> FastAPI:
    engine = create_async_engine(
        cfg.async_url(conf.database_url), pool_size=5, connect_args={"server_settings": {"timezone": "Asia/Seoul"}}
    )
    sessionmaker = async_sessionmaker(engine, expire_on_commit=False)
    admin = admin or Admin(conf.user_jwks_url)
    catalog = catalog or Catalog(conf.catalog_url)
    stop = asyncio.Event()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = asyncio.create_task(consumer.run(conf.kafka_brokers, sessionmaker, stop)) if start_consumer else None
        yield
        stop.set()
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await engine.dispose()

    app = FastAPI(title="seatline analytics", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(HttpMetrics)
    errors.install(app)
    app.state.sessionmaker = sessionmaker

    @app.get("/healthz")
    async def healthz():
        return {"status": "ok"}

    @app.get("/readyz")
    async def readyz():
        try:
            async with sessionmaker() as s:
                await asyncio.wait_for(s.execute(text("SELECT 1")), 2)
            return {"status": "ok", "checks": {"db": True}}
        except Exception:
            return JSONResponse({"status": "unavailable", "checks": {"db": False}}, status_code=503)

    @app.get("/metrics")
    async def metrics():
        return Response(render(), media_type="text/plain; version=0.0.4")

    async def event_or_404(event_id: str) -> dict:
        e = await catalog.event(event_id)
        if not e:
            raise ApiError(404, "NOT_FOUND", "공연을 찾을 수 없어요.")
        return e

    @app.get("/api/analytics/shows/{event_id}/sales", dependencies=[Depends(admin)])
    async def sales(event_id: str):
        e = await event_or_404(event_id)
        async with sessionmaker() as s:
            return await stats.sales(s, e)

    @app.get("/api/analytics/shows/{event_id}/hourly", dependencies=[Depends(admin)])
    async def hourly(event_id: str):
        e = await event_or_404(event_id)
        async with sessionmaker() as s:
            return await stats.hourly(s, event_id, e["openAt"])

    @app.get("/api/analytics/top-shows", dependencies=[Depends(admin)])
    async def top():
        titles = await catalog.titles()
        async with sessionmaker() as s:
            return await stats.top_shows(s, titles)

    return app


def main() -> None:
    import uvicorn

    conf = cfg.load()
    setup_tracing(conf.service)
    uvicorn.run(create_app(conf), host="0.0.0.0", port=conf.port, log_config=None, access_log=False)


if __name__ == "__main__":
    main()
