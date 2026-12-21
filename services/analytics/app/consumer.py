"""aiokafka 컨슈머(그룹 analytics-sales). lifespan에서 시작·종료. 처리 후 커밋(at-least-once + inbox)."""

import asyncio
import json

from aiokafka import AIOKafkaConsumer
from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind

from app.handlers import TOPICS, handle
from app.log import logger
from app.metrics import consumer_events, consumer_seconds

GROUP = "analytics-sales"
tracer = trace.get_tracer("analytics")


async def run(brokers: list[str], sessionmaker, stop: asyncio.Event) -> None:
    while not stop.is_set():
        consumer = AIOKafkaConsumer(
            *TOPICS, bootstrap_servers=brokers, group_id=GROUP, enable_auto_commit=False, auto_offset_reset="earliest"
        )
        try:
            await consumer.start()
            logger.info("kafka consumer started", extra={"group": GROUP})
            while not stop.is_set():
                batch = await consumer.getmany(timeout_ms=1000, max_records=200)
                for msgs in batch.values():
                    for m in msgs:
                        await process(sessionmaker, m)
                if batch:
                    await consumer.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("kafka consumer 오류, 3초 뒤 다시 연결", exc_info=True)
            await asyncio.sleep(3)
        finally:
            await consumer.stop()


async def process(sessionmaker, m) -> None:
    carrier = {k: v.decode() for k, v in (m.headers or [])}
    ctx = propagate.extract(carrier)
    with (
        tracer.start_as_current_span(f"consume {m.topic}", context=ctx, kind=SpanKind.CONSUMER),
        consumer_seconds.labels(m.topic).time(),
    ):
        try:
            env = json.loads(m.value)
        except (TypeError, ValueError):
            consumer_events.labels(m.topic, "error").inc()
            return
        for attempt in range(1, 6):
            try:
                async with sessionmaker() as s, s.begin():
                    done = await handle(s, env)
                consumer_events.labels(m.topic, "ok" if done else "skipped_duplicate").inc()
                if done:  # 처리한 이벤트마다 한 줄(trace_id로 한 예매의 로그를 모아 볼 수 있게, O7)
                    logger.info("이벤트 처리", extra={"topic": m.topic, "event_id": env.get("id")})
                return
            except Exception:
                logger.warning(
                    "이벤트 처리 실패",
                    extra={"topic": m.topic, "event_id": env.get("id"), "attempt": attempt},
                    exc_info=True,
                )
                await asyncio.sleep(0.2 * 2**attempt)
        consumer_events.labels(m.topic, "error").inc()
