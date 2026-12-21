# web (Next.js). 루트 Makefile이 make -C web <타깃> 으로 부른다.
.PHONY: deps test test-int lint build image
deps:
	@[ -d node_modules ] || npm ci --no-audit --no-fund
test: deps
	@npx vitest run
test-int:
	@echo "web: 통합 테스트 없음(브라우저 E2E는 make e2e)"
lint: deps
	@npx eslint . && npx prettier --check . && npx tsc --noEmit
build: deps
	@npx next build
image:
	docker build -t localhost:5001/web:dev .
