# syntax=docker/dockerfile:1
# 빌드 컨텍스트: 레포 루트 (libs/go/kit 공유 모듈 포함). make build SVC=queue
FROM golang:1.27 AS build
WORKDIR /src
COPY libs/go/kit/go.mod libs/go/kit/go.sum libs/go/kit/
COPY services/queue/go.mod services/queue/go.sum services/queue/
RUN cd services/queue && go mod download
COPY libs/go/kit libs/go/kit
COPY services/queue services/queue
RUN cd services/queue && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/seed ./cmd/seed

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/ /app/
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/server"]
