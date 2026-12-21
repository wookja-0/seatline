# syntax=docker/dockerfile:1
FROM python:3.12-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./

FROM python:3.12-slim
ENV PATH=/app/.venv/bin:$PATH TZ=Asia/Seoul PYTHONUNBUFFERED=1
WORKDIR /app
COPY --from=build /app /app
USER 65532:65532
EXPOSE 8080
# 마이그레이션 Job: alembic upgrade head
CMD ["python", "-m", "app.main"]
