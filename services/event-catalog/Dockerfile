# syntax=docker/dockerfile:1
# 빌드 컨텍스트: 레포 루트 (libs/go/kit 공유 모듈 포함). make build SVC=event-catalog
FROM golang:1.27 AS build
WORKDIR /src
COPY libs/go/kit/go.mod libs/go/kit/go.sum libs/go/kit/
COPY services/event-catalog/go.mod services/event-catalog/go.sum services/event-catalog/
RUN cd services/event-catalog && go mod download
COPY libs/go/kit libs/go/kit
COPY services/event-catalog services/event-catalog
RUN cd services/event-catalog && for c in server migrate seed; do \
      CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/$c ./cmd/$c || exit 1; done

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/ /app/
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/server"]
