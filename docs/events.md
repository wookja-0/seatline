# 이벤트 스키마

모든 Kafka 이벤트는 같은 공통 형식(envelope)을 쓰고, 필드는 추가만 할 수 있습니다. 아래는 이벤트별 `data` 필드와 계약 테스트이며, JSON Schema 원본은 `api/events/<type>.json`으로 이 문서와 같아야 합니다.

- 공통 형식(envelope)과 멱등 규칙: [domain-flows.md](domain-flows.md)
- 토픽, 파티션 키, 보존 기간: [kafka.md](kafka.md)

## 공통 메시지 형식(envelope)

```json
{ "id": "uuidv7", "type": "<토픽 이름>", "source": "<서비스>", "time": "+09:00 RFC3339", "version": 1, "data": { } }
```

- 헤더: `traceparent`, `content-type: application/json`
- 공통 타입: `SeatRef = { seatId, zone, row, no, grade, price }`

> [!IMPORTANT]
> `version`이 바뀌는 변경(필드 삭제, 의미 변경)은 하지 않습니다. 필드 추가만 허용하고, 컨슈머는 모르는 필드를 무시합니다.

## 이벤트 목록

| type | source | data | 구독 |
|---|---|---|---|
| `queue.admitted` | queue | `{ showId, userId, jti, expiresAt }` | analytics |
| `reservation.held` | reservation | `{ reservationId, code, userId, showId, eventId, eventTitle, seats: SeatRef[], amount, holdExpiresAt }` | payment, analytics |
| `reservation.confirmed` | reservation | `{ reservationId, code, userId, showId, eventId, eventTitle, venue, startsAt, seats: SeatRef[], amount, paymentId, confirmedAt }` | notification, analytics |
| `reservation.cancelled` | reservation | `{ reservationId, code, userId, showId, eventId, eventTitle, venue, startsAt, seats: SeatRef[], amount, reason, cancelledAt }` | payment, notification, analytics |
| `reservation.expire-requested` | expiry-worker | `{ reservationId, holdExpiresAt }` | reservation |
| `payment.ready` | payment | `{ paymentId, reservationId, userId, method, amount, sessionId }` | analytics |
| `payment.completed` | payment | `{ paymentId, reservationId, userId, method, amount, approvedAt }` | reservation, analytics |
| `payment.failed` | payment | `{ paymentId, reservationId, userId, method, amount, reason, countsAsFailure }` | reservation, analytics |
| `payment.refund-requested` | reservation | `{ reservationId, paymentId, amount, reason }` | payment |
| `payment.refunded` | payment | `{ paymentId, reservationId, code, eventTitle, userId, amount, method, refundedAt }` | notification, analytics |
| `event.seats` | reservation | `{ showId, seatId, zone, grade, state: AVAILABLE\|HELD\|SOLD, version }` | event-catalog |
| `notification.dlq` | notification | `{ original: <원본 이벤트>, error, attempts, failedAt }` | (재처리 스크립트) |

- `reason` 값: [kafka.md](kafka.md) "토픽 목록" 표 기준
- `payment.failed.countsAsFailure`: `USER_CANCELED`면 false, 나머지는 true. reservation은 이 값으로 실패 횟수 계산
- `event.seats.version`: 좌석 행의 version. event-catalog는 더 작은 version이 늦게 오면 무시
- 이메일·이름 같은 개인정보는 이벤트에 넣지 않음(notification은 user 내부 API로 조회)

## 계약 테스트 (`make contract`)

| 쪽 | 검증 내용 |
|---|---|
| 발행 | 서비스마다 "이벤트를 만드는 함수"의 결과를 `api/events/<type>.json` 스키마로 검증(Go `santhosh-tekuri/jsonschema`, TS `ajv`, Python `jsonschema`) |
| 구독 | `api/events/examples/<type>.json` 예시를 컨슈머 핸들러에 넣어 처리되는지 확인 |

스키마를 바꾸면 예시 파일도 함께 바꾸고, `make contract`가 모든 서비스에서 통과해야 합니다.
