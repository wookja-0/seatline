# event-catalog (Go). 루트 Makefile이 make -C services/event-catalog <타깃> 으로 부른다.
.PHONY: test test-int lint build image sqlc
test:
	go test -json ./... 
test-int:
	go test -json -tags integration -count=1 ./integration/...
lint:
	golangci-lint run --config ../../.golangci.yml ./... && golangci-lint run --config ../../.golangci.yml --build-tags integration ./...
build:
	go build ./...
image:
	docker build -f Dockerfile -t localhost:5001/event-catalog:dev ../..
sqlc:
	sqlc generate
