# 핵심 도메인 흐름

좌석·예약·결제 상태, 예매 Saga(인증 → 승인 2단계 결제), 환불, 경쟁 조건, 대기열, 선점 만료, 이벤트 공통 형식을 정리합니다.

## 좌석·예약 상태 머신

```mermaid
stateDiagram-v2
  AVAILABLE --> HELD: hold
  HELD --> CONFIRMED: payment.completed
  HELD --> AVAILABLE: 만료 / 결제 3회 실패 / 사용자 취소
  CONFIRMED --> AVAILABLE: 사용자 취소(환불)
```

- **선점 TTL**: **5분**(`HOLD_TTL=5m`), 예약 행의 `hold_expires_at`에 저장
- **동시 선점 방지**: 좌석 행의 `version` 컬럼으로 낙관적 락(`UPDATE ... WHERE id=? AND version=?`)
- **금액 스냅샷**: 선점 시점의 event-catalog 가격으로 계산해 예약에 저장(`amount`, 좌석별 등급·가격). 이후 가격이 바뀌어도 이 값으로 결제
- **취소 사유(`reason`)**

  | 값 | 의미 |
  |---|---|
  | `EXPIRED` | 선점 만료 |
  | `PAYMENT_FAILED` | 결제 3회 실패 |
  | `USER_CANCELED` | 결제 전 사용자 취소 |
  | `REFUNDED` | 확정 후 취소 |

## 결제 시도 상태 머신

예약 하나에 결제 시도(payment)가 여러 번 생길 수 있습니다. **진행 중(READY, CONFIRMING) 시도는 예약당 1건**만 허용합니다(부분 유니크 인덱스).

```mermaid
stateDiagram-v2
  READY --> CONFIRMING: 사용자 승인(successUrl)
  CONFIRMING --> DONE: PG 승인 성공
  DONE --> REFUNDED: 환불
  READY --> FAILED: 결제창 취소·카드 거절
  CONFIRMING --> FAILED: PG 승인 실패
  READY --> EXPIRED: 선점 만료
```

## 예매 Saga

reservation이 오케스트레이터이고, 결제는 인증 → 승인 2단계입니다.

1. `POST /reservations` 요청. `X-Admission-Token` 헤더(queue가 발급한 단기 JWT) 필수
2. reservation이 event-catalog를 HTTP로 호출해 좌석, 회차, 가격 확인
3. 하나의 DB 트랜잭션에서 처리
   - seat를 HELD로 변경
   - reservation 행 생성(`amount`, `hold_expires_at` 포함)
   - outbox에 `reservation.held` 기록
4. outbox relay(reservation 내부 goroutine, 폴링 방식)가 Kafka로 발행
5. payment가 `reservation.held`를 구독해 자기 DB에 **예약 프로젝션**(reservationId, userId, amount, holdExpiresAt, 상태) 생성
6. web이 결제 수단 화면에서 `POST /api/payments {reservationId, method}` 호출. payment 확인 항목
   - 프로젝션이 아직 없으면 `409 RESERVATION_NOT_READY` + `Retry-After: 1` (web이 자동 재시도)
   - 요청자 JWT `sub`와 예약의 userId 일치
   - 예약이 HELD이고 남은 선점 시간이 `PAYMENT_MIN_REMAINING`(기본 30초) 이상
   - 진행 중인 결제 시도 없음(있으면 그 시도의 결제창 URL 반환)
7. payment가 mock-pg에 결제 세션 생성(`POST /v1/sessions`, 서버 간 호출). payment 행 READY, `payment.ready` 발행, web에 `checkoutUrl` 반환
8. web이 `checkoutUrl`(`/pg/checkout/{sessionId}`)로 이동. 사용자가 가짜 결제창에서 결제 수단을 확인하고 **[승인]** 또는 **[취소]** 선택
   - 승인: mock-pg가 `successUrl?paymentId=&pgToken=&amount=`로 리다이렉트
   - 취소·카드 거절: `failUrl?paymentId=&code=&message=`로 리다이렉트. `code`는 `USER_CANCELED`, `CARD_DECLINED`, `LIMIT_EXCEEDED`, `SESSION_EXPIRED` 중 하나이고, payment가 같은 이름의 `payment.failed` 사유로 기록(`SESSION_EXPIRED`는 `EXPIRED`로)
9. web의 `/payments/success`가 `POST /api/payments/confirm {paymentId, pgToken, amount}` 호출. payment 처리 순서
   1. 요청자와 결제 소유자 확인
   2. **금액 검증**: 요청 `amount`가 예약 스냅샷 금액과 다르면 승인하지 않고 `422 AMOUNT_MISMATCH`
   3. 예약이 아직 HELD이고 만료 전인지 확인. 아니면 승인하지 않고 `409 HOLD_EXPIRED`(인증만 된 상태라 청구 없음)
   4. 상태를 CONFIRMING으로 바꾸고 mock-pg 승인 API 호출(`POST /v1/payments/confirm`, `Idempotency-Key: {paymentId}`)
   5. 성공 → DONE, `payment.completed` 발행. 실패 → FAILED, `payment.failed`(사유 포함) 발행
10. web의 `/payments/fail`이 `POST /api/payments/{paymentId}/fail {code}`로 시도를 FAILED로 기록(payment가 `payment.failed` 발행). 선점 시간이 남아 있으면 같은 예약으로 재결제 가능
11. reservation이 결과 처리
    - `payment.completed`: CONFIRMED로 변경, `reservation.confirmed` 발행
    - `payment.failed`: 실패 횟수 증가(`USER_CANCELED`는 제외). **3회째**면 AVAILABLE로 되돌리고 `reservation.cancelled`(reason `PAYMENT_FAILED`) 발행, 그 전에는 HELD 유지
12. expiry-worker가 1분마다 만료된 HELD를 찾아 `reservation.expire-requested` 발행. reservation이 AVAILABLE로 바꾸고 `reservation.cancelled`(reason `EXPIRED`) 발행
13. payment가 `reservation.cancelled`를 구독해 그 예약의 READY 시도를 EXPIRED로 바꾸고 mock-pg 세션 무효화(`POST /v1/sessions/{id}/expire`). 이후 결제창에서 승인을 눌러도 실패

## 확정 후 취소(환불)

1. 사용자가 `DELETE /reservations/{id}` 호출. 예약이 CONFIRMED면 reservation이 CANCELLED(reason `REFUNDED`)로 바꾸고 좌석을 AVAILABLE로 되돌린 뒤, `reservation.cancelled`와 `payment.refund-requested`를 같은 outbox 트랜잭션으로 발행
2. payment가 mock-pg 취소 API(`POST /v1/payments/{id}/cancel`, `Idempotency-Key: refund-{paymentId}`) 호출, REFUNDED로 변경, `payment.refunded` 발행
3. notification이 `payment.refunded`를 받아 환불 완료 메일 발송

결제 전(HELD) 취소는 환불 없이 reason `USER_CANCELED`로 끝납니다.

## 경쟁 조건과 예외

모든 항목은 테스트로 재현해 검증합니다.

| # | 상황 | 처리 |
|---|---|---|
| R1 | 승인 API 성공 직후 같은 시점에 선점 만료 처리 | reservation이 이미 CANCELLED인 예약에 `payment.completed`를 받으면 `payment.refund-requested` 발행 → 환불 |
| R2 | 결제창에서 늦게 승인(선점 만료 후) | confirm 단계에서 `HOLD_EXPIRED`로 승인 호출 자체를 하지 않음. 청구 없음 |
| R3 | `/payments/success` 새로고침, 네트워크 재시도, Istio retry | confirm은 paymentId 기준 멱등. DONE이면 같은 결과를 그대로 반환, mock-pg에도 같은 Idempotency-Key |
| R4 | URL의 `amount` 변조 | `AMOUNT_MISMATCH`, 승인하지 않음 |
| R5 | 결제창을 닫고 돌아오지 않음 | READY로 남다가 선점 만료(12, 13단계)로 EXPIRED |
| R6 | mock-pg 승인은 됐는데 payment가 결과를 저장하기 전에 죽음 | **reconciler**가 1분마다 30초 넘은 CONFIRMING 시도를 mock-pg `GET /v1/payments/{id}`로 조회해 DONE/FAILED로 마무리 |
| R7 | 같은 예약으로 결제 버튼 연타, 여러 탭 | 진행 중 시도 1건 제한. 기존 READY 시도의 결제창 URL 반환 |
| R8 | 다른 사용자의 paymentId로 confirm 호출 | JWT `sub` 불일치로 `403` |

## 대기열

Redis 키 구조는 [data-model.md](data-model.md) "queue (Redis)"에 있습니다.

| 동작 | 처리 |
|---|---|
| 오픈 전 `enter` | `queue:open:{showId}`보다 이전이면 `409 QUEUE_NOT_OPEN` |
| `enter` | 이미 있으면 기존 순번 반환(멱등). 없으면 `ZADD NX queue:{showId} <now_ms> <userId>`, 처음 순번을 `queue:initial:*`에 저장. 대기 인원이 0이고 여유가 있으면 바로 입장 처리 |
| `status` | 하트비트 갱신(`queue:hbz:{showId}`의 score를 현재 시각으로) 후 `ZRANK`로 순번 반환. 입장 허용됐으면 admission token 반환 |
| `DELETE /api/queue/{showId}` | 대기 취소. ZSET·하트비트·입장 정보 삭제 |

admitter 루프(1초 주기, 레플리카 1 + Redis 락 `queue:lock:admitter`):

1. 하트비트가 60초 넘게 끊긴 사용자(창을 닫은 사용자)를 ZSET에서 제거
2. `ADMIT_RATE`(기본 50/s)만큼 `ZPOPMIN` → 입장 토큰의 `jti`를 `queue:admitted:*`에 TTL 10분 저장, `queue.admitted` 발행
3. `queue_waiting`, `queue:peak:*` 갱신

- **admission token**: queue가 서명한 JWT(`exp` 10분, `showId`·`jti` 클레임), reservation이 검증([security.md](security.md)). 재발급하면 이전 토큰 무효
- **예상 대기 시간**: 순번 / `ADMIT_RATE`(초)

## 선점 만료 (expiry-worker)

- 주기 `EXPIRY_INTERVAL`(기본 60초), 레플리카 1
- reservation DB를 읽기 전용 계정으로 조회: `status='HELD' AND hold_expires_at < now()`, 최대 500건
- 건마다 `reservation.expire-requested` 발행(키 reservationId). 같은 예약에 여러 번 발행돼도 reservation이 상태를 보고 무시
- 테스트 설정: `HOLD_TTL=30s`, `EXPIRY_INTERVAL=5s`([testing.md](testing.md) S7·S8)

## 이벤트 공통 형식(envelope)

```json
{
  "id": "0193b6c4-...-uuidv7",
  "type": "reservation.held",
  "source": "reservation",
  "time": "2026-12-07T14:00:00+09:00",
  "version": 1,
  "data": { "reservationId": "...", "userId": "...", "showId": "...", "seats": [{"seatId": "...", "grade": "R", "price": 99000}], "amount": 198000, "holdExpiresAt": "2026-12-07T14:05:00+09:00" }
}
```

- Kafka 헤더: `traceparent`, `content-type: application/json`
- 멱등성: 컨슈머가 **inbox 테이블**(`processed_events(id PK)`)로 보장. 같은 `id`가 다시 오면 처리하지 않음
- 스키마: `api/events/*.json`(JSON Schema)이 기준. 이벤트별 `data` 필드는 [events.md](events.md)
