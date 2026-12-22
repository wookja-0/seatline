# Istio 정책과 실습 시나리오

Gateway 라우팅, 메시 설정, Istio 기능별 실습 시나리오 9가지를 정리합니다. 시나리오 4–9를 실제로 적용하고 측정한 결과는 [experiments.md](experiments.md)의 E4–E9에 있습니다.

## 라우팅

`localhost` 단일 호스트에서 경로 기반으로 라우팅합니다.

| 경로 | 서비스 | 비고 |
|---|---|---|
| `/api/users`, `/api/auth` | user | |
| `/api/events`, `/api/shows` | event-catalog | |
| `/api/queue` | queue | |
| `/api/reservations` | reservation | |
| `/api/payments` | payment | |
| `/api/analytics` | analytics | |
| `/api-docs` | swagger-ui (`docs` ns) | API 문서. `/api/` 규칙에 걸리지 않는 공개 경로 |
| `/pg/` | mock-pg | 가짜 PG 결제창. 브라우저가 직접 여는 경로로, 외부 도메인인 실제 PG를 흉내 냄 |
| `/` | web | 나머지 전부. VirtualService에서 `/api/*`, `/pg/` 규칙보다 **아래**에 배치 |

## 메시 설정

- `meshConfig.defaultConfig.holdApplicationUntilProxyStarts: true`: sidecar가 뜨기 전에 앱이 Kafka·DB 연결을 시도해 실패하는 것을 방지
- 마이그레이션 Job과 seed Job: `sidecar.istio.io/inject: "false"`

## 실습 시나리오

| # | 시나리오 | 리소스 | 검증 |
|---|---|---|---|
| 1 | 메시 전체 mTLS | `PeerAuthentication` STRICT (ns `seatline`) | `istioctl x describe pod`, Kiali 자물쇠 아이콘 |
| 2 | gateway에서 JWT 검증 | `RequestAuthentication`(user JWKS, issuer·서명·만료. aud는 서비스가 검증해 401), `AuthorizationPolicy`(아래 공개 경로 외에는 토큰 필수. `/api/analytics/*`는 JWT 클레임 `role=admin` 필수) | 토큰 없이 `/api/reservations` 요청하면 403 |
| 3 | 서비스 간 호출 제한 | `AuthorizationPolicy`: [security.md](security.md) "서비스 간 권한" 표 전체(user·event-catalog·queue `/internal/*`, mock-pg `/v1/*`·`/pg/*`) | 다른 파드에서 mock-pg `/v1/payments/confirm` curl 시 403, 브라우저 결제창은 열림 |
| 4 | 오픈 시점 rate limit | `EnvoyFilter` local rate limit(gateway, `/api/queue`) | k6에서 429 비율 확인 |
| 5 | 장애 주입 | `VirtualService` fault: payment → mock-pg `/v1/payments/confirm`에 지연 3s 50%, abort 503 30% | `payment.failed`(CONFIRM_FAILED) 기록, 웹은 재시도 안내. 3회째 실패에서 `reservation.cancelled`(PAYMENT_FAILED) |
| 6 | timeout, retry | payment → mock-pg에 timeout 2s, retries 2(`5xx,reset`). confirm은 `Idempotency-Key`가 있어 재시도해도 한 번만 승인 | Jaeger 트레이스에서 재시도 확인, mock-pg 승인 건수 1건 |
| 7 | circuit breaker | `DestinationRule` mock-pg subset `confirm`(메시 `VirtualService`로 `/v1/payments/confirm`만 이 subset으로, E7): `outlierDetection{consecutive5xxErrors: 3, interval: 10s, baseEjectionTime: 30s, maxEjectionPercent: 100}`, `connectionPool.http{http1MaxPendingRequests: 10, maxRequestsPerConnection: 10}` (mock-pg 레플리카 2) | mock-pg 한 파드만 실패율 100% → 그 파드가 ejection되고 승인이 다른 파드로 성공, Envoy 통계 `outlier_detection.ejections_active` |
| 8 | canary | event-catalog v1/v2(v2는 응답 헤더 `x-catalog-version: v2`만 다름, `version` 라벨), `DestinationRule` subset + `VirtualService` weight 90/10 → 50/50 → 0/100 | `scripts/verify/canary.sh`가 200회 호출해 헤더 비율이 가중치 ±5%p, Kiali 트래픽 비율 |
| 9 | UI canary (헤더·쿠키 기반) | web v1/v2(`APP_VERSION`만 다름). 쿠키 `canary=1`이면 v2, 그 외 v1. 이후 weight 90/10 → 0/100 | 쿠키 유무에 따라 푸터 `web v1`/`web v2`(S15), weight 단계마다 200회 호출 비율 ±5%p |

시나리오 2의 공개 경로(토큰 없이 허용): `/api/auth`, `POST /api/users`, `GET /api/events*`, `GET /api/shows/*/seats`, `GET /api/queue/*/stats`, `/pg/*`, `/api-docs`, `/`(web)

## 주의

- `/pg/*`는 JWT 검사에서 제외. 실제 PG 결제창은 우리 토큰을 모르는 외부 페이지이기 때문이며, 대신 mock-pg가 세션 ID(추측 불가한 UUID)와 만료로 접근 제한

> [!WARNING]
> Istio retry는 멱등한 요청에만 적용합니다. POST는 결제 승인처럼 `Idempotency-Key`를 보장한 경로에만 허용하고, 나머지 POST에는 retry를 적용하지 않습니다.
