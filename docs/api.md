# API 명세

서비스별 HTTP API의 경로, 인증, 요청·응답 필드, 오류 코드입니다. `make contract`가 이 문서와 OpenAPI(`api/openapi/`)의
경로·응답 코드를 비교합니다. 이벤트는 [events.md](events.md)에 있습니다.

> [!TIP]
> 클러스터가 떠 있으면 http://localhost/api-docs 에서 Swagger UI로 같은 OpenAPI 명세를 보고 바로 호출해 볼 수
> 있습니다. 로그인이 필요한 API는 `POST /api/auth/login`으로 받은 토큰을 Authorize에 넣습니다. 내부 경로(`/internal/*`,
> `/v1/*`)는 Gateway에서 막혀 있어 404가 납니다.

[공통](#공통) · [user](#user-nestjs) · [event-catalog](#event-catalog-go) · [queue](#queue-go) · [reservation](#reservation-go) · [payment](#payment-nestjs) · [mock-pg](#mock-pg-go) · [analytics](#analytics-fastapi) · [web](#web-nextjs)

## 공통

| 항목 | 규칙 |
|---|---|
| 외부 경로 | `/api/...`. Istio가 접두어를 떼지 않고 그대로 전달하고, 서비스가 `/api/<자원>`을 직접 라우팅(예: user는 `/api/users`, `/api/auth/*`) |
| 내부 경로 | `/internal/...`. Gateway에 노출하지 않고 AuthorizationPolicy로 호출 서비스 제한 |
| 형식 | JSON, 필드는 camelCase. 시간은 `+09:00` RFC3339, 금액은 원 단위 정수, ID는 UUIDv7 문자열 |
| 인증 | `Authorization: Bearer <JWT>`. 표의 "인증" 열이 `공개`면 토큰 없이 허용 |
| 목록 응답 | `{ "items": [...], "nextCursor": "..." \| null }`. 기본 20개, `?limit=`(최대 100), `?cursor=` |
| 상태 확인 | 모든 서비스에 `GET /healthz`(살아 있음), `GET /readyz`(DB·Kafka·Redis 연결 확인), `GET /metrics`. Gateway에는 노출 안 함 |

### 오류

모든 서비스가 같은 형식을 씁니다.

```json
{ "error": { "code": "SEAT_NOT_AVAILABLE", "message": "사람이 읽을 설명", "details": {} } }
```

| HTTP | code | 의미 |
|---|---|---|
| 400 | `VALIDATION_FAILED` | 입력 검증 실패. `details.fields`에 필드별 사유 |
| 401 | `UNAUTHENTICATED` | 토큰 없음·만료·서명 오류 |
| 403 | `FORBIDDEN` | 권한 없음(다른 사람의 자원, admin 아님) |
| 404 | `NOT_FOUND` | 자원 없음 |
| 409 | 자원별 코드 | 상태 충돌 |
| 429 | `RATE_LIMITED` | Istio rate limit(본문은 Envoy 기본, web은 상태 코드로 판단) |
| 500 | `INTERNAL` | 그 외 |

---

## user (NestJS)

| 메서드·경로 | 인증 | 요청 | 응답 | 오류 |
|---|---|---|---|---|
| `POST /api/users` | 공개 | `{ email, password, name }` | 201 `{ id, email, name, role }` | 400, 409 `EMAIL_TAKEN` |
| `POST /api/auth/login` | 공개 | `{ email, password }` | 200 `{ accessToken, expiresAt, user: { id, email, name, role } }` | 400, 401 `INVALID_CREDENTIALS` |
| `GET /api/users/me` | 필요 | — | 200 `{ id, email, name, role }` | 401 |
| `GET /api/auth/.well-known/jwks.json` | 공개 | — | JWKS | |
| `GET /internal/users/{id}` | 내부(notification SA) | — | 200 `{ id, email, name }` | 404 |

- 검증: email 형식, password 8–72자, name 1–20자
- 로그인 실패: 이메일 존재 여부와 상관없이 같은 응답(`INVALID_CREDENTIALS`)

## event-catalog (Go)

| 메서드·경로 | 인증 | 요청 | 응답 | 오류 |
|---|---|---|---|---|
| `GET /api/events` | 공개 | `?genre=`, `?featured=true`(다른 값은 필터 없음), `?status=OPEN\|SOON\|SOLDOUT` | `{ items: [Event] }` | 400 `VALIDATION_FAILED`(잘못된 status) |
| `GET /api/events/{id}` | 공개 | — | `EventDetail` | 404 |
| `GET /api/shows/{id}/seats` | 공개 | `?zone=A\|B\|C\|2F`(없으면 A) | `{ showId, zone, rows: [{ name, grade, seats: [{ no, seatId, state }] }], zones: [{ id, name, left }] }` | 404, 400 `VALIDATION_FAILED`(잘못된 zone) |
| `GET /internal/shows/{id}` | 내부(reservation SA) | — | `{ showId, eventId, eventTitle, venue, startsAt, openAt }` | 404 |
| `GET /internal/shows/{id}/seats/{seatId}` | 내부(reservation SA) | — | `{ seatId, showId, grade, price, zone, row, no }` | 404 |

- `Event`: `{ id, title, titleEn, genre, venue, startDate, endDate, priceFrom, status, openAt, posterColor, posterMotif, featured }`
- `EventDetail`: `Event` + `{ ageRating, runningMinutes, intermissionMinutes, grades: [{ grade, price }], shows: [{ id, startsAt, left: { VIP, R, S }, total: { VIP, R, S }, soldOut }] }`
- 좌석 `state`: `AVAILABLE` · `HELD` · `SOLD`. 본인이 선점한 좌석도 `HELD`(선택 상태는 web이 따로 관리)
- 잔여 수와 좌석 상태: `event.seats` 구독으로 갱신되는 Redis 캐시에서 조회(정확한 값의 원본은 reservation DB)
- `status` 계산: `openAt > now`면 `SOON`, 모든 회차 잔여 0이면 `SOLDOUT`, 그 외에는 `OPEN`

## queue (Go)

| 메서드·경로 | 인증 | 요청 | 응답 | 오류 |
|---|---|---|---|---|
| `POST /api/queue/{showId}/enter` | 필요 | — | 200 `{ rank, initialRank, admitRate }` | 409 `QUEUE_NOT_OPEN`(오픈 전), 404 |
| `GET /api/queue/{showId}/status` | 필요 | — | 200 `{ state: "WAITING", rank, initialRank, admitRate, checkedAt }` 또는 `{ state: "ADMITTED", admissionToken, expiresAt }` | 404 `NOT_IN_QUEUE` |
| `DELETE /api/queue/{showId}` | 필요 | — | 204 | |
| `GET /api/queue/{showId}/stats` | 공개 | — | `{ waiting, peakWaiting, admitRate, etaSeconds }` | 404 |
| `GET /internal/jwks` | 내부(reservation SA) | — | 입장 토큰 JWKS | |
| `GET /internal/admissions/{showId}/{userId}` | 내부(reservation SA) | — | `{ jti, expiresAt }` | 404 |

- `enter`는 멱등: 이미 대기 중이면 기존 순번 반환(새로고침해도 순번 유지)
- 하트비트: `status`를 60초 동안 한 번도 부르지 않은 사용자(창을 닫은 경우)는 대기열에서 제외. 다시 들어오면 맨 뒤
- 같은 사용자의 여러 탭: 같은 순번 공유. 입장 토큰은 사용자당 회차당 1개이고 가장 마지막에 받은 것만 유효(새로 발급하면 이전 `jti` 무효화)
- 대기열이 비어 있고 입장 여유가 있으면 `enter` 직후 바로 `ADMITTED`

## reservation (Go)

| 메서드·경로 | 인증 | 요청 | 응답 | 오류 |
|---|---|---|---|---|
| `POST /api/reservations` | 필요 + `X-Admission-Token` | `{ showId, seatIds: [..최대 4] }` | 201 `Reservation` | 403 `ADMISSION_EXPIRED`, 409 `SEAT_NOT_AVAILABLE`(`details.seatIds`), 409 `ACTIVE_HOLD_EXISTS`(`details.reservationId`), 400 `TOO_MANY_SEATS` |
| `GET /api/reservations` | 필요 | `?status=` | `{ items: [Reservation] }`(본인 것만) | 400(잘못된 status) |
| `GET /api/reservations/{id}` | 필요 | — | `Reservation` | 403, 404 |
| `DELETE /api/reservations/{id}` | 필요 | — | 200 `Reservation` | 403, 404, 409 `NOT_CANCELLABLE`(이미 취소, 결제 진행 중 `CONFIRMING`, 공연 시작 후) |

- `Reservation`: `{ id, code, showId, eventId, eventTitle, venue, startsAt, seats: [{ seatId, zone, row, no, grade, price }], amount, status: HELD|CONFIRMED|CANCELLED, reason, holdExpiresAt, paymentFailures, lastPaymentFailure, heldAt, confirmedAt, cancelledAt }`
- `code`: 사람이 읽는 예매번호 `R-` + UUIDv7 **뒤** 8자리 대문자(앞 8자리는 시각이라 약 65초 동안 같은 값이 나옴)
- 한 사용자는 같은 회차에 HELD 예약을 하나만 가질 수 있음(`ACTIVE_HOLD_EXISTS`)
- `paymentFailures`, `lastPaymentFailure`: `payment.failed` 이벤트로 갱신
- 결제 시도의 진행 상태(READY, CONFIRMING 등)와 `authorizedAt`은 reservation에 없음. 화면은 `GET /api/payments?reservationId=`로 조회

## payment (NestJS)

| 메서드·경로 | 인증 | 요청 | 응답 | 오류 |
|---|---|---|---|---|
| `POST /api/payments` | 필요 | `{ reservationId, method: card\|easy\|bank }` | 201 `{ paymentId, checkoutUrl, expiresAt }` | 400, 409 `RESERVATION_NOT_READY`(+`Retry-After: 1`), 409 `PAYMENT_IN_PROGRESS`(`details.checkoutUrl`), 409 `HOLD_TOO_SHORT`, 409 `HOLD_EXPIRED`, 403, 503 `PG_UNAVAILABLE` |
| `POST /api/payments/confirm` | 필요 | `{ paymentId, pgToken, amount }` | 200 `{ paymentId, status: DONE, reservationId }`(PG 승인이 `PG_CONFIRM_TIMEOUT`을 넘으면 `status: CONFIRMING`, reconciler가 마무리) | 422 `AMOUNT_MISMATCH`, 409 `HOLD_EXPIRED`, 402 `CONFIRM_FAILED`, 403, 404 |
| `POST /api/payments/{id}/fail` | 필요 | `{ code }` | 200 `{ paymentId, status: FAILED, reservationId }` | 400, 403, 404 |
| `GET /api/payments/{id}` | 필요 | — | `Payment` | 403, 404 |
| `GET /api/payments` | 필요 | `?reservationId=` | `{ items: [Payment] }` | |

- `Payment`: `{ id, reservationId, method, amount, status, failureCode, pgSessionId, createdAt, authorizedAt, confirmedAt, refundedAt }`
- `HOLD_TOO_SHORT`: 남은 선점 시간이 `PAYMENT_MIN_REMAINING`(30초) 미만
- `checkoutUrl` = `/pg/checkout/{sessionId}`(같은 origin 상대 경로)
- confirm은 `paymentId` 기준 멱등. 이미 DONE이면 200과 같은 본문

## mock-pg (Go)

서버 간(`/v1/*`, payment SA만)

| 메서드·경로 | 요청 | 응답 |
|---|---|---|
| `POST /v1/sessions` | `{ paymentId, orderId, orderName, amount, method, successUrl, failUrl, expiresAt }` | 201 `{ sessionId, checkoutUrl }` · 400 `INVALID_REDIRECT`(허용 origin 밖) |
| `POST /v1/sessions/{id}/expire` | — | 204 |
| `POST /v1/payments/confirm` (`Idempotency-Key`) | `{ paymentId, pgToken, amount }` | 200 `{ paymentId, status: DONE, approvedAt }` · 400 `INVALID_TOKEN` · 400 `AMOUNT_MISMATCH` · 503(장애 설정) |
| `POST /v1/payments/{paymentId}/cancel` (`Idempotency-Key`) | `{ reason, amount }` | 200 `{ status: CANCELED, canceledAt }` · 404 · 409 `NOT_APPROVED` |
| `GET /v1/payments/{paymentId}` | — | 200 `{ paymentId, status: READY\|AUTHORIZED\|DONE\|CANCELED\|EXPIRED, amount, approvedAt }` · 404 |

브라우저(`/pg/*`, ingress gateway만)

| 메서드·경로 | 동작 |
|---|---|
| `GET /pg/checkout/{sessionId}` | 200 결제창 HTML. 세션 없음 404·만료 410 안내 페이지 |
| `POST /pg/checkout/{sessionId}/authorize` | form `outcome=approve\|declined\|limit\|cancel`. 303 → `successUrl?paymentId=&pgToken=&amount=` 또는 `failUrl?paymentId=&code=`. 세션 없음 404 |

- `pgToken`: 1회용, 10분 만료
- 승인 지연·실패: `CONFIRM_LATENCY_MS`, `CONFIRM_FAIL_RATE`([config.md](config.md), [architecture.md](architecture.md))

## analytics (FastAPI)

> [!NOTE]
> 토큰이 없거나 `role≠admin`인 요청은 서비스까지 오지 않고 Gateway AuthorizationPolicy가 403으로 막습니다. 본문은 공통 오류 JSON이 아닌 Envoy 평문 `RBAC: access denied`이므로 web은 403 상태만 보고 처리합니다.

| 메서드·경로 | 인증 | 응답 |
|---|---|---|
| `GET /api/analytics/shows/{eventId}/sales` | admin(토큰 없음·admin 아님 403, 만료·변조 401, 없는 공연 404) | `{ asOf, sold, capacity, soldRate, revenue, payment: { attempts, completed, declined, abandoned, successRate }, grades: [{ grade, sold, capacity, rate }], shows: [{ showId, startsAt, sold, left, rate, revenue, paymentFailures }] }` |
| `GET /api/analytics/shows/{eventId}/hourly` | admin(토큰 없음·admin 아님 403, 만료·변조 401, 없는 공연 404) | `{ openAt, buckets: [{ hour: "20", count }] }`(오픈 시각부터 1시간 단위, 최대 24개) |
| `GET /api/analytics/top-shows` | admin(토큰 없음·admin 아님 403, 만료·변조 401) | `{ items: [{ eventId, title, sold }] }` |

- 지표 정의: [observability.md](observability.md) "비즈니스 지표"

## web (Next.js)

별도 API는 없고 `GET /healthz`만 제공합니다.
