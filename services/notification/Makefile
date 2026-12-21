# notification 서비스 (NestJS). 루트 Makefile이 make -C services/notification <타깃> 으로 부른다.
IMAGE ?= localhost:5001/notification
TAG ?= dev

.PHONY: deps test test-int lint build image
deps:
	@[ -d node_modules ] || npm ci --no-audit --no-fund
test: deps
	@npx prisma generate >/dev/null && npm test
test-int: deps
	@npx prisma generate >/dev/null && npm run test:int
lint: deps
	@npx prisma generate >/dev/null && npm run lint
build: deps
	@npm run build
image:
	docker build -t $(IMAGE):$(TAG) .
