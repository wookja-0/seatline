# Kafka 토픽

토픽별 파티션 수, 파티션 키, 보존 정책과 컨슈머 그룹 이름 규칙을 정리합니다. 이벤트 페이로드는 [events.md](events.md)에 있습니다.

- 브로커: 로컬 단일 브로커라 모든 토픽 `replicas: 1`
- 관리: 모든 토픽을 `KafkaTopic` CR로 관리(`deploy/kafka/topics/`)
- 컨슈머 그룹 이름: `<service>-<purpose>` (예: `notification-mailer`, `analytics-sales`)

## 토픽 목록

| 토픽 | 파티션 | 키 | 정책 | 비고 |
|---|---|---|---|---|
| `queue.admitted` | 3 | userId | delete, 1d | |
| `reservation.held` | 6 | reservationId | delete, 7d | 예약 1건에 좌석 최대 4개. 좌석·금액 스냅샷, `holdExpiresAt` 포함 |
| `reservation.confirmed` | 6 | reservationId | delete, 7d | |
| `reservation.cancelled` | 6 | reservationId | delete, 7d | `reason`: `EXPIRED`, `PAYMENT_FAILED`, `USER_CANCELED`, `REFUNDED` |
| `reservation.expire-requested` | 3 | reservationId | delete, 1d | |
| `payment.ready` | 3 | reservationId | delete, 7d | 결제 시도 생성(결제창 열림). 이탈률 집계용 |
| `payment.completed` | 3 | reservationId | delete, 7d | |
| `payment.failed` | 3 | reservationId | delete, 7d | `reason`: `USER_CANCELED`, `CARD_DECLINED`, `LIMIT_EXCEEDED`, `CONFIRM_FAILED`, `EXPIRED`, `AMOUNT_MISMATCH`. reservation은 `USER_CANCELED`를 실패 횟수에서 제외 |
| `payment.refund-requested` | 3 | reservationId | delete, 7d | reservation → payment |
| `payment.refunded` | 3 | reservationId | delete, 7d | 환불 완료. notification, analytics가 구독 |
| `notification.dlq` | 1 | — | delete, 14d | |
| `event.seats` | 6 | seatId | **compact** | 좌석 최신 상태 스냅샷 |

## 파티션 키와 순서

- 예약·결제 이벤트: 모두 **reservationId**를 키로 사용. 한 토픽 안에서는 같은 예약의 이벤트 순서 보장
- 좌석 단위 순서: `event.seats`(키 seatId)에서만 필요. reservation이 좌석 상태가 바뀔 때마다 좌석별로 발행

> [!IMPORTANT]
> 토픽이 다르면 순서가 보장되지 않습니다. 컨슈머는 도착 순서가 아니라 현재 상태를 보고 판단합니다.
> 예를 들어 payment가 `reservation.cancelled`를 `reservation.held`보다 먼저 받으면 프로젝션을 CANCELLED로 만들어 두고, 나중에 온 held는 무시합니다.
