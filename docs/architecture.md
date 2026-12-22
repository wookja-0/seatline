# 아키텍처

서비스 구성과 네임스페이스, 서비스별 책임·API·Kafka 토픽, 레포 구조를 정리합니다.

```
                                브라우저
                                   │
                    Istio IngressGateway (localhost:80, JWT, rate limit)
                                   ├── /        → web (Next.js, 같은 origin)
                                   │  /api/*  ↓
   ┌─────────────┬─────────────────┼───────────────┬──────────────────┐
 user        event-catalog       queue        reservation          payment ──HTTP──▶ mock-pg
(NestJS)        (Go)             (Go)            (Go)              (NestJS)           (Go)
   │             │  ▲              │           │   ▲   │              │  ▲   (브라우저 → /pg/* 결제창도 mock-pg)
   │             │  └──HTTP────────┼───────────┘   │   │              │  │
   ▼             ▼                 ▼               │   ▼              ▼  │
 Postgres   Postgres+Redis       Redis             │ Postgres(outbox)    │
                                   │               │   │                 │
                                   ▼               │   ▼                 │
══════════════════════════════ Kafka (Strimzi, KRaft) ══════════════════════════════
     queue.admitted · reservation.* · payment.* · notification.dlq · event.seats
══════════════════════════════════════════════════════════════════════════════════
          │                    │                       │
   expiry-worker (Go)   notification (NestJS)    analytics (FastAPI)
   (reservation DB        ├─▶ user /internal (수신자 조회)  └─▶ Postgres
    읽기 전용)              └─▶ Mailpit / Slack
```

## 네임스페이스

| ns | 내용 | Istio 주입 |
|---|---|---|
| `seatline` | 애플리케이션 서비스 전부 | **enabled** |
| `kafka` | Strimzi operator, Kafka 클러스터, kafka-ui | disabled |
| `data` | Postgres, Redis, Mailpit | disabled |
| `gitea` | 로컬 Git 서버(GitOps용) | disabled |
| `istio-system` | Istio, Kiali, Prometheus, Grafana, Jaeger | — |
| `observability` | OTel Collector | disabled |
| `docs` | Swagger UI(API 문서, `/api-docs`) | disabled |
| `keda`, `argocd` | GitOps, 자동 확장 | disabled |

> [!NOTE]
> Kafka와 DB는 메시 밖에 배치합니다. Strimzi 브로커에 sidecar를 붙이면 리스너·브로커 간 통신 문제가 자주 발생합니다. 앱 sidecar에서 메시 밖으로 나가는 평문 TCP는 정상 동작합니다.

## 서비스

### 공통 사항

| 항목 | 내용 |
|---|---|
| HTTP | 포트 `8080`. `/healthz`(liveness), `/readyz`(DB·Kafka 연결 확인), `/metrics`(Prometheus) |
| 로그 | stdout JSON 구조화 로그. 필드 `ts`, `level`, `service`, `trace_id`, `msg`. web은 `proxy.ts`가 요청마다 JSON 접근 로그 기록(Next.js 자체 시작 메시지는 평문) |
| 트레이싱 | OpenTelemetry, OTLP를 `otel-collector.observability:4317`로 전송. Kafka 메시지 헤더로 `traceparent` 전파 |
| 설정 | 환경변수만 사용(12-factor). 비밀값은 K8s Secret |
| DB | database-per-service. 로컬에서는 Postgres 인스턴스 1개에 서비스별 DB·유저 분리 |

### 책임과 API

| 서비스 | 언어 / 스택 | 책임 | 주요 API |
|---|---|---|---|
| **user** | NestJS (Fastify), Prisma | 가입, 로그인, JWT(RS256) 발급, JWKS 제공 | `POST /users`, `POST /auth/login`, `GET /.well-known/jwks.json` |
| **event-catalog** | Go (chi, pgx, sqlc), Redis | 공연, 회차, 좌석 조회와 좌석 상태 캐시. 공연 데이터에 화면용 필드(`genre`, `titleEn`, `posterColor`, `posterMotif`, `ageRating`, `runningMinutes`, `openAt`) 포함 | `GET /events`(`?genre=`, `?featured=true`), `GET /events/{id}`(회차·등급별 잔여 포함), `GET /shows/{id}/seats?zone=` |
| **queue** | Go, Redis(ZSET) | 대기열 진입, 순번 조회, 초당 N명 입장 허용, 입장 토큰 발급 | `POST /queue/{showId}/enter`, `GET /queue/{showId}/status`(순번, 처음 순번, 입장 속도, 토큰), `GET /queue/{showId}/stats`(현재 대기 인원, 최대 대기 인원) |
| **reservation** | Go (chi, pgx, sqlc) | 좌석 선점(금액 스냅샷), 확정, 취소·환불 요청, 결제 실패 횟수 관리. **Saga 오케스트레이터**, Outbox | `POST /reservations`, `GET /reservations`(내 예매, JWT `sub` 기준), `GET /reservations/{id}`(상태, 사유, `holdExpiresAt`, 좌석·금액, 결제 실패 횟수, `heldAt`), `DELETE /reservations/{id}` |
| **payment** | NestJS (Fastify), Prisma | 결제 시도 생성, 승인(인증 → 승인 2단계), 환불, 미확정 건 정리(reconciler). 예약 프로젝션 보유 | `POST /payments`, `POST /payments/confirm`, `POST /payments/{id}/fail`, `GET /payments/{id}`, `GET /payments?reservationId=` |
| **mock-pg** | Go (net/http, html/template) | 가짜 PG. 서버 간 API와 브라우저용 결제창 제공. 환경변수로 지연·실패율 조절 | 서버 간: `POST /v1/sessions`, `POST /v1/sessions/{id}/expire`, `POST /v1/payments/confirm`, `POST /v1/payments/{id}/cancel`, `GET /v1/payments/{id}` · 브라우저: `GET /pg/checkout/{sessionId}`, `POST /pg/checkout/{sessionId}/authorize` |
| **expiry-worker** | Go | 만료된 HELD 예약을 찾아 만료 요청(reservation DB 읽기 전용 계정) | — |
| **notification** | NestJS, `@confluentinc/kafka-javascript` | 예매 확정·취소·환불 완료 메일(Mailpit) 및 Slack 웹훅. 3회 실패 시 DLQ([notification.md](notification.md)) | — |
| **analytics** | FastAPI, SQLAlchemy 2(async), aiokafka | 공연별 판매 현황, 시간대별 예매량, 결제 성공률·결제창 이탈·실패 사유 집계 | `GET /analytics/shows/{id}/sales`, `GET /analytics/shows/{id}/hourly`, `GET /analytics/top-shows` |
| **web** | Next.js (App Router, TS, Tailwind) | 예매 UI 전체(목록, 대기열, 좌석 선택, 결제 수단 선택, 결제 결과, 내 예매, 어드민) | 페이지는 [web.md](web.md) |

### Kafka 발행·구독

| 서비스 | 발행 | 구독 |
|---|---|---|
| event-catalog | — | `event.seats` |
| queue | `queue.admitted` | — |
| reservation | `reservation.*`, `payment.refund-requested`, `event.seats` | `payment.completed`, `payment.failed`, `reservation.expire-requested` |
| payment | `payment.ready`, `payment.completed`, `payment.failed`, `payment.refunded` | `reservation.held`, `reservation.cancelled`, `payment.refund-requested` |
| expiry-worker | `reservation.expire-requested` | — |
| notification | `notification.dlq` | `reservation.confirmed`, `reservation.cancelled`, `payment.refunded` |
| analytics | — | `queue.admitted`, `reservation.*`, `payment.*` |

user, mock-pg, web은 Kafka를 사용하지 않습니다.

| 언어 | Kafka 클라이언트 |
|---|---|
| Go | `github.com/twmb/franz-go` |
| NestJS | `@confluentinc/kafka-javascript` (KafkaJS 호환 API) |
| Python | `aiokafka` |

### mock-pg 환경변수

| 변수 | 내용 |
|---|---|
| `CONFIRM_FAIL_RATE`(0–1), `CONFIRM_LATENCY_MS` | 승인 API의 실패율과 지연 |
| `ALLOWED_REDIRECT_ORIGINS` | successUrl·failUrl로 허용하는 origin 목록(오픈 리다이렉트 방지). 기본 `http://localhost` |

결제창에는 E2E용 **테스트 결과 선택**(승인, 카드 거절, 한도 초과)이 있어 브라우저 시나리오를 결정적으로 만들 수 있습니다.

### Go 서비스 공통

- 마이그레이션: `goose`
- 이미지: multi-stage 빌드, `gcr.io/distroless/static` 기반
- `GOMAXPROCS`: CPU limit에 맞춤

## 레포 구조

```
seatline/
├── README.md, README.en.md   # 소개·빠른 시작(한국어, 영어)
├── Makefile                  # 타깃 목록은 docs/operations.md
├── Tiltfile
├── .gitattributes  .gitignore
├── .secrets/                 # make secrets 결과 (gitignore)
├── docs/                     # 설계·명세·기록
├── api/
│   ├── openapi/<svc>.yaml    # docs/api.md 기준
│   └── events/               # <type>.json 스키마 + examples/
├── services/
│   ├── user/  payment/  notification/          # NestJS
│   ├── event-catalog/  queue/  reservation/  mock-pg/  expiry-worker/   # Go
│   └── analytics/                              # FastAPI
├── libs/go/kit/              # Go 서비스 공통 모듈(로그·오류·메트릭·OTel·Kafka·JWT·seed 데이터)
├── web/                      # Next.js + e2e/
├── deploy/
│   ├── k3d/cluster.yaml
│   ├── platform/             # istio/·istio-addons/, strimzi/, otel-collector/, kafka-ui/, grafana/(dashboards, alerting), profiles/(lite·standard), gitops/(gitea·argocd·keda values)
│   ├── data/                 # postgres(+init sql, bootstrap Job), redis, mailpit
│   ├── kafka/                # Kafka CR(kafkaExporter), KafkaNodePool, topics/
│   ├── swagger-ui/           # API 문서(Swagger UI). 명세는 make deploy가 api/openapi에서 ConfigMap으로 만듦
│   ├── istio/                # gateway, virtualservice, peerauthentication, requestauthentication, authz, ratelimit(EnvoyFilter), experiments/(DestinationRule 포함)
│   ├── charts/service/       # 공통 Helm chart
│   ├── values/               # values-<svc>.yaml (이미지 태그, KEDA ScaledObject), test-overrides.yaml, profile-lite.yaml(16GB 기기)
│   └── argocd/               # root.yaml, apps/
├── scripts/                  # make 타깃별 스크립트(platform.sh, deploy.sh, seed.sh, verify-all.sh 등)
│   ├── host/                 # detect.sh (make host, bash 3.2 호환), doctor.sh (make doctor)
│   ├── lib/                  # common.sh(.host/host.env 읽기, REPO_ROOT·BASE_URL), result.sh, mailpit.sh, http.sh, services.sh, gitea.sh
│   ├── verify/               # <feature>.sh, oversell.sql (make verify / verify-all)
│   ├── contract/             # openapi_check.py (make contract)
│   ├── gen/                  # grafana_dashboards.py
│   └── ops/                  # dlq-replay.sh, burst-confirmed.sh
├── load-test/                # k6 open-rush.js, fill-queue.js
└── artifacts/                # results/, e2e/, load/ (gitignore)
```

### 공통 Helm chart

`deploy/charts/service/`가 서비스마다 다음을 만듭니다.

- Deployment(버전 라벨 `version: v1`, canary용), Service, ServiceAccount
- HPA, PDB, probe 3종(startupProbe 포함), resources
- 서비스별 Secret과 ConfigMap 참조
- ServiceMonitor 미사용. Prometheus 애드온이 Istio 머지 메트릭을 수집
