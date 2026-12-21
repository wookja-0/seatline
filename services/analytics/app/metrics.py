import time

from prometheus_client import CollectorRegistry, Counter, Histogram, ProcessCollector, generate_latest
from starlette.middleware.base import BaseHTTPMiddleware

from app.log import logger

registry = CollectorRegistry()
ProcessCollector(registry=registry)
http = Histogram(
    "http_server_requests_seconds",
    "HTTP 서버 요청 처리 시간",
    ["method", "route", "status"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10),
    registry=registry,
)
consumer_events = Counter("kafka_consumer_events_total", "처리한 이벤트", ["topic", "result"], registry=registry)
consumer_seconds = Histogram("kafka_consumer_processing_seconds", "이벤트 처리 시간", ["topic"], registry=registry)
QUIET = {"/healthz", "/readyz", "/metrics"}


def render() -> bytes:
    return generate_latest(registry)


class HttpMetrics(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        start = time.perf_counter()
        response = await call_next(request)
        route = getattr(request.scope.get("route"), "path", "unmatched")
        http.labels(request.method, route, str(response.status_code)).observe(time.perf_counter() - start)
        if route not in QUIET:
            logger.info(
                "http request",
                extra={
                    "method": request.method,
                    "route": route,
                    "status": response.status_code,
                    "duration_ms": round((time.perf_counter() - start) * 1000),
                },
            )
        return response
