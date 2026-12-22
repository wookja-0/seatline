# 설정, 리소스, Helm values

모든 앱은 8080 포트 하나로 뜨고, 서비스별 차이는 `deploy/values/values-<svc>.yaml`의 환경변수와 리소스 값에만 있습니다.
아래에 환경변수 기본값, 리소스·레플리카·HPA, 플랫폼 구성 값, 공통 Helm chart values 형식을 모았습니다.

[공통 환경변수](#공통-환경변수) · [서비스별 환경변수](#서비스별-환경변수) · [리소스·레플리카](#리소스레플리카) · [Helm values](#공통-helm-chart-values-deploychartsservicevaluesyaml) · [포트](#포트-요약) · [테스트](#테스트)

## 공통 환경변수

| 이름 | 값 | 비고 |
|---|---|---|
| `PORT` | `8080` | |
| `TZ` | `Asia/Seoul` | |
| `SERVICE_NAME` | 서비스 이름 | 로그 `service`, OTel `service.name` |
| `LOG_LEVEL` | `info` | |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector.observability:4317` | |
| `OTEL_TRACES_SAMPLER` | `always_on` | 로컬 실습이라 전량 수집 |
| `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` | `none` | 메트릭은 Prometheus `/metrics`, 로그는 stdout. 켜 두면 Node SDK가 gRPC 포트(4317)에 HTTP로 보내 415 |
| `KAFKA_BROKERS` | `seatline-kafka-kafka-bootstrap.kafka.svc:9092` | Kafka 쓰는 서비스만 |
| `DATABASE_URL` | Secret `<svc>-db`의 `url` | DB 쓰는 서비스만 |
| `REDIS_URL` | `redis://redis.data.svc:6379/0` | event-catalog, queue. mock-pg는 DB 1(`redis://redis.data.svc:6379/1`) |
| `USER_JWKS_URL` | `http://user.seatline:8080/api/auth/.well-known/jwks.json` | JWT 검증 서비스만 |

## 서비스별 환경변수

| 서비스 | 이름 | 기본값 | 설명 |
|---|---|---|---|
| user | `JWT_PRIVATE_KEY_PATH` | `/secrets/jwt/private.pem` | Secret `user-jwt-keys` 마운트 |
| user | `JWT_TTL` | `1h` | |
| event-catalog | `SEAT_CACHE_REBUILD_ON_START` | `true` | Redis가 비어 있으면 복원([data-model.md](data-model.md)) |
| event-catalog | `APP_VERSION` | `v1` | 응답 헤더 `x-catalog-version`. canary 실습([E8](experiments.md))의 v2 배포는 `v2` |
| queue | `ADMIT_RATE` | `50` | 초당 입장 인원 |
| queue | `ADMISSION_TTL` | `10m` | |
| queue | `HEARTBEAT_TTL` | `60s` | |
| queue | `ADMISSION_PRIVATE_KEY_PATH` | `/secrets/admission/private.pem` | |
| reservation | `HOLD_TTL` | `5m` | 테스트 `30s` |
| reservation | `MAX_SEATS_PER_RESERVATION` | `4` | |
| reservation | `MAX_PAYMENT_FAILURES` | `3` | |
| reservation | `OUTBOX_POLL_INTERVAL` | `200ms` | |
| reservation | `QUEUE_INTERNAL_URL` | `http://queue.seatline:8080` | 입장 토큰 검증 |
| reservation | `CATALOG_INTERNAL_URL` | `http://event-catalog.seatline:8080` | |
| reservation | `ADMISSION_REQUIRED` | `true` | `false`면 입장 토큰 검증 생략(대기열 도입 전 임시 경로용) |
| reservation | `PAYMENT_URL` | `http://payment.seatline:8080` | 취소 전 진행 중(CONFIRMING) 결제 확인. 사용자 토큰으로 `/api/payments?reservationId=` 호출 |
| payment | `PAYMENT_MIN_REMAINING` | `30s` | 테스트 `5s`(`HOLD_TTL=30s`에서도 결제 시작 가능) |
| payment | `RECONCILE_INTERVAL` | `60s` | |
| payment | `RECONCILE_AFTER` | `30s` | CONFIRMING 정리 기준 |
| payment | `MOCK_PG_URL` | `http://mock-pg.seatline:8080` | |
| payment | `PG_CONFIRM_TIMEOUT` | `20s` | mock-pg 승인 호출 전체 제한. 초과 시 CONFIRMING 유지 → reconciler가 정리 |
| payment | `PUBLIC_BASE_URL` | `http://localhost` | successUrl·failUrl 생성용 |
| mock-pg | `CONFIRM_FAIL_RATE` | `0` | 0–1 |
| mock-pg | `CONFIRM_LATENCY_MS` | `0` | |
| mock-pg | `ALLOWED_REDIRECT_ORIGINS` | `http://localhost` | 쉼표 구분. `HTTP_PORT`가 80이 아니면 `http://localhost:<port>` |
| mock-pg | `SESSION_TTL` | `5m` | |
| expiry-worker | `EXPIRY_INTERVAL` | `60s` | 테스트 `5s` |
| expiry-worker | `EXPIRY_BATCH` | `500` | |
| notification | [notification.md](notification.md) "환경변수" 참고 | | |
| analytics | `CATALOG_URL` | `http://event-catalog.seatline:8080` | 회차·좌석 수·공연명(공개 `/api/events`) |
| web | `APP_VERSION` | `v1` | canary 이미지는 `v2` |
| web | `NEXT_PUBLIC_BASE_PATH` | (빈 값) | |
| web | `PAYMENT_MIN_REMAINING` | `30s` | 결제 버튼 비활성 기준. payment와 같은 값(테스트 `5s`) |

> [!TIP]
> 테스트용 짧은 값은 `deploy/values/test-overrides.yaml` 한 파일에 모여 있습니다. `make deploy OVERRIDES=test`로 적용하고, 끝나면 `make deploy`로 원래 값으로 되돌립니다.

## 리소스·레플리카

`standard` 프로필 기준입니다. `lite`(16GB 기기)는 [local-setup.md](local-setup.md) "메모리 프로필" 값으로 덮어씁니다.

### 앱

파드당 값이며 sidecar는 별도입니다(요청 64Mi/50m, 상한 192Mi).

| 서비스 | 요청 CPU/메모리 | 상한 메모리 | 레플리카 | 확장 |
|---|---|---|---|---|
| Go 5종(event-catalog, queue, reservation, mock-pg, expiry-worker) | 50m / 64Mi | 256Mi | 1 (mock-pg 2) | 부하 테스트 때 event-catalog·queue·reservation HPA 1–3(CPU 70%) |
| NestJS 3종(user, payment, notification) | 100m / 128Mi | 512Mi | 1 | notification KEDA 1–3. user 사이드카 한도 512Mi |
| analytics | 100m / 128Mi | 512Mi | 1 | KEDA 1–2 |
| web | 100m / 128Mi | 512Mi | 1 (canary 때 v2 1) | |

### 플랫폼

| 구성 | 요청 메모리 | 상한 | 비고 |
|---|---|---|---|
| istiod / ingressgateway | 256Mi / 128Mi | 512Mi / 256Mi | `profile=default` + 아래 값 |
| Prometheus | 512Mi | 1Gi | 보존 2일 |
| Grafana, Kiali, Jaeger | 128Mi · 128Mi · 256Mi | 256Mi · 256Mi · 512Mi | Jaeger 메모리 저장(최대 50,000 trace) |
| OTel Collector | 64Mi | 256Mi | |
| Strimzi operator | 256Mi | 384Mi | |
| Kafka(KRaft, 1노드) | 1Gi | 1.5Gi | `persistent-claim` 10Gi, `-Xms512m -Xmx768m`, kafkaExporter 64Mi |
| kafka-ui | 256Mi | 384Mi | |
| Swagger UI | 32Mi | 64Mi | `docs` ns, `deploy/swagger-ui/` |
| Postgres | 256Mi | 512Mi | PVC 5Gi |
| Redis | 64Mi | 128Mi | AOF |
| Mailpit | 32Mi | 64Mi | |
| ArgoCD, Gitea, KEDA | 512Mi · 128Mi · 128Mi | 1Gi · 256Mi · 256Mi | |

### 합계와 공통 규칙

- 합계 요청: 약 5–6Gi(`lite`는 kafka-ui·Kiali 0, agent 노드 0이라 약 4.5–5Gi)
- 노드 메모리: `make status`로 사용률 확인, 85% 초과 시 경고
- PDB: 레플리카 2 이상인 서비스에만 사용(`minAvailable: 1`). 1개짜리에 두면 노드 비우기가 막힘
- probe: `startupProbe` `/healthz`(실패 30회 × 2초), `livenessProbe` `/healthz`(10초), `readinessProbe` `/readyz`(5초)

## 공통 Helm chart values (`deploy/charts/service/values.yaml`)

```yaml
name: reservation            # Deployment·Service·ServiceAccount 이름
version: v1                  # 라벨 version (canary subset)
image:
  repository: k3d-seatline-registry:5001/reservation
  tag: dev                   # make release가 SHA로 바꾼다
replicas: 1
port: 8080
env: {}                      # 이 서비스 전용 (위 표)
envFromSecrets: []           # [{ name: reservation-db, keys: { DATABASE_URL: url } }]
secretMounts: []             # [{ secret: queue-admission-keys, path: /secrets/admission }]
resources:
  requests: { cpu: 50m, memory: 64Mi }
  limits: { memory: 256Mi }
hpa: { enabled: false, min: 1, max: 3, cpu: 70 }
keda: { enabled: false, group: "", topics: [], lagThreshold: 50, min: 1, max: 3 }
pdb: { enabled: false }
migration:                   # 배포 전 Job (sidecar 주입 끔)
  enabled: true
  command: ["/app/migrate", "up"]
istio:
  inject: true
podAnnotations:
  prometheus.io/scrape: "true"
  prometheus.io/port: "8080"
  prometheus.io/path: "/metrics"
```

- 서비스별 차이는 `deploy/values/values-<svc>.yaml`에만 기록
- chart는 `helm lint` 통과 필요(`make lint`에 포함)

## 포트 요약

| 대상 | 포트 |
|---|---|
| 모든 앱 | 8080 (HTTP, `/metrics` 포함) |
| Kafka bootstrap | 9092 (plain, 메시 밖) |
| Postgres / Redis | 5432 / 6379 |
| Mailpit | SMTP 1025, UI·API 8025 |
| OTel Collector | 4317 (gRPC), 4318 (HTTP) |
| 호스트 → 클러스터 | `HTTP_PORT`(기본 80) → ingressgateway |

## 테스트

| ID | 내용 | 기대 |
|---|---|---|
| CF1 | 모든 Deployment에 requests·limits·probe 3종·annotation | `scripts/verify/manifests.sh`가 누락 0 |
| CF2 | 환경변수 | 각 서비스가 시작 시 필수 값 누락이면 즉시 종료하고 이름을 로그로 남김 |
| CF3 | `make deploy OVERRIDES=test` / 원복 | 값이 바뀌고 되돌아옴 |
| CF4 | 노드 메모리 | 전체 시나리오 실행 중 85% 미만(`make status` 기록) |
