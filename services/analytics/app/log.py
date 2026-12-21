"""JSON 로그: ts(KST), level, service, trace_id, span_id, msg (docs/observability.md)"""

import json
import logging
import os
import sys

from opentelemetry import trace

from app.kst import fmt, now

_STD = set(logging.LogRecord("", 0, "", 0, "", None, None).__dict__) | {"message", "asctime", "taskName"}


class JsonFormatter(logging.Formatter):
    def format(self, r: logging.LogRecord) -> str:
        ctx = trace.get_current_span().get_span_context()
        out = {
            "ts": fmt(now()),
            "level": r.levelname.lower(),
            "service": os.environ.get("SERVICE_NAME", "analytics"),
            "trace_id": format(ctx.trace_id, "032x") if ctx.is_valid else "",
            "msg": r.getMessage(),
        }
        if ctx.is_valid:
            out["span_id"] = format(ctx.span_id, "016x")
        out.update({k: v for k, v in r.__dict__.items() if k not in _STD})
        if r.exc_info:
            out["err"] = self.formatException(r.exc_info)
        return json.dumps(out, ensure_ascii=False, default=str)


logger = logging.getLogger("seatline")
if not logger.handlers:
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(JsonFormatter())
    logger.addHandler(h)
    logger.setLevel(os.environ.get("LOG_LEVEL", "info").upper())
    logger.propagate = False
