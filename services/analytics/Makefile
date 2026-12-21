# analytics (FastAPI). 루트 Makefile이 make -C services/analytics <타깃> 으로 부른다.
.PHONY: test test-int lint build image
test:
	uv run pytest -q -m "not integration"
test-int:
	uv run pytest -q -m integration
lint:
	uv run ruff check . && uv run ruff format --check .
build:
	uv run python -c "import app.main"
image:
	docker build -t localhost:5001/analytics:dev .
