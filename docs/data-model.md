# 데이터 모델과 seed

서비스마다 자기 DB만 쓰고(Postgres 한 인스턴스에 DB 6개), Redis는 키 접두어와 DB 번호로 나눠 씁니다. 서비스별 테이블과 Redis 키, seed 데이터는 아래에서 차례로 설명합니다.

## 로컬 DB 구성

Postgres 한 인스턴스에 서비스마다 DB와 계정을 따로 만듭니다. 서비스 계정은 자기 DB에만 접속할 수 있습니다.

| DB | 계정 | 사용 서비스 |
|---|---|---|
| `user_db` | `svc_user` | user |
| `catalog_db` | `svc_catalog` | event-catalog |
| `reservation_db` | `svc_reservation`, `svc_reservation_ro`(SELECT만) | reservation, expiry-worker(읽기 전용) |
| `payment_db` | `svc_payment` | payment |
| `notification_db` | `svc_notification` | notification |
| `analytics_db` | `svc_analytics` | analytics |

- **Postgres**: `deploy/data/postgres.yaml`, StatefulSet, PVC 5Gi
- **초기화**: `postgres-bootstrap` Job이 `make platform`마다 `deploy/data/postgres-init.sql`(ConfigMap) 실행. 멱등, 비밀번호도 매번 맞춤
- **비밀번호**: `make secrets`가 만든 Secret에서 주입([security.md](security.md))
- **스키마**: 서비스별 마이그레이션 Job이 배포 때 적용, Job은 sidecar 주입 끔
  - Go `goose`
  - NestJS: Prisma 마이그레이션 SQL을 `dist/migrate.js`로 적용
  - Python `alembic`
- **Redis**: 한 인스턴스(`deploy/data/redis.yaml`, AOF 켬). 키 접두어로 서비스 구분(DB 0: `catalog:`, `queue:` / DB 1: mock-pg `pg:`)
- **시각**: 모든 시각 컬럼 `timestamptz`, DB `timezone = 'Asia/Seoul'`

## user_db

| 테이블 | 컬럼 |
|---|---|
| `users` | `id uuid PK`, `email citext UNIQUE`, `password_hash text`(argon2id), `name`, `role`(`user`·`admin`), `created_at` |

## catalog_db (event-catalog)

| 테이블 | 컬럼 |
|---|---|
| `events` | `id`, `title`, `title_en`, `genre`, `venue`, `start_date`, `end_date`, `age_rating`, `running_minutes`, `intermission_minutes`, `open_at`, `poster_color`, `poster_motif`, `featured bool` |
| `grade_prices` | `event_id`, `grade`(`VIP`·`R`·`S`), `price` · PK(event_id, grade) |
| `shows` | `id`, `event_id`, `starts_at` |
| `seats` | `id`, `show_id`, `zone`(`A`·`B`·`C`·`2F`), `row`, `no`, `grade` · UNIQUE(show_id, zone, row, no) |

좌석 상태 캐시(Redis):

| 키 | 타입 | 내용 |
|---|---|---|
| `catalog:seat:{showId}` | 해시 | `seatId → state:version` |
| `catalog:left:{showId}` | 해시 | `VIP\|R\|S → 잔여 수` |
| `catalog:ready` | STRING | 캐시 초기화 완료 표시. 없으면 다시 초기화하고 `event.seats`를 처음부터 읽음 |

- `event.seats`를 받아 갱신
- 캐시가 비어 있으면 복원: reservation 내부 API 없이 catalog DB 기준 "전부 AVAILABLE"로 초기화 → `event.seats` compacted 토픽을 처음부터 읽어 반영

## reservation_db

| 테이블 | 컬럼 |
|---|---|
| `seat_states` | `seat_id PK`, `show_id`, `zone`, `grade`(`event.seats` 발행용 복사), `state`(`AVAILABLE`·`HELD`·`SOLD`), `reservation_id NULL`, `version int` |
| `reservations` | `id`, `code UNIQUE`, `user_id`, `show_id`, `event_id`, `amount`, `status`, `reason`, `hold_expires_at`, `payment_failures int`, `last_payment_failure`, `payment_id NULL`(확정한 결제, 환불 요청에 사용), `held_at`, `confirmed_at`, `cancelled_at` · 부분 유니크 (user_id, show_id) WHERE status='HELD' |
| `reservation_seats` | `reservation_id`, `seat_id`, `zone`, `row`, `no`, `grade`, `price`(스냅샷) |
| `outbox` | `id`(=이벤트 id), `topic`, `key`, `payload jsonb`, `traceparent`(기록할 때의 트레이스, 발행 헤더로 이어 붙임), `created_at`, `published_at NULL` |
| `processed_events` | `id PK`, `processed_at` (inbox) |

- `seat_states`: seed 때 catalog의 좌석 목록으로 채움(같은 seat_id)
- outbox relay: 200ms마다 `published_at IS NULL`을 `created_at` 순으로 최대 100건 `FOR UPDATE SKIP LOCKED`로 가져와 발행 후 표시
- 발행 성공 뒤에 표시하므로 중복 발행 가능 → 컨슈머 inbox가 차단

## payment_db

| 테이블 | 컬럼 |
|---|---|
| `reservation_projection` | `reservation_id PK`, `user_id`, `code`, `order_name`(mock-pg 상품명), `event_title`, `amount`, `hold_expires_at`, `status`, `updated_at` |
| `payments` | `id`, `reservation_id`, `user_id`, `method`, `amount`, `status`(`READY`·`CONFIRMING`·`DONE`·`FAILED`·`EXPIRED`·`REFUNDED`), `failure_code`, `pg_session_id`, `created_at`, `authorized_at`, `confirmed_at`, `refunded_at` · 부분 유니크 (reservation_id) WHERE status IN ('READY','CONFIRMING') |
| `outbox`, `processed_events` | reservation과 같음 |

## notification_db

| 테이블 | 컬럼 |
|---|---|
| `processed_events` | inbox |
| `sent_mails` | `event_id PK`, `mail_type`, `to_email`, `message_id`, `sent_at` |

## analytics_db

| 테이블 | 컬럼 |
|---|---|
| `processed_events` | inbox |
| `sales` | `reservation_id PK`, `event_id`, `show_id`, `amount`, `grade_counts jsonb`, `confirmed_at`, `cancelled_at NULL` |
| `payment_attempts` | `payment_id PK`, `reservation_id`, `event_id`, `status`, `reason`, `created_at`, `finished_at` |
| `hourly_sales` | `event_id`, `hour_start`, `count` · PK(event_id, hour_start) |

## mock-pg

DB 없이 Redis DB 1(`REDIS_URL` 필수)에 상태를 둡니다. 레플리카끼리 같은 상태를 공유합니다.

| 키 | 타입 | 내용 |
|---|---|---|
| `pg:session:{sessionId}` | STRING TTL 24h | 세션·결제 상태 JSON |
| `pg:payment:{paymentId}` | STRING TTL 24h | paymentId → sessionId |
| `pg:token:{pgToken}` | STRING TTL 10m | 1회용 pgToken → paymentId |
| `pg:idem:{key}` | STRING TTL 24h | Idempotency-Key 첫 응답 |
| `pg:idemlock:{key}` | STRING TTL 30s | 같은 Idempotency-Key 동시 요청을 하나씩 처리하는 락 |

- reconciler 검증(R6)은 mock-pg가 아니라 payment를 재시작

## queue (Redis)

| 키 | 타입 | 내용 |
|---|---|---|
| `queue:{showId}` | ZSET | member userId, score 진입 시각(ms) |
| `queue:hbz:{showId}` | ZSET | 하트비트. member userId, score 마지막 `status` 시각(ms). admitter가 60초 넘은 사람을 한 번의 범위 조회로 대기열에서 제거(사용자별 TTL 키를 하나씩 보지 않으려고) |
| `queue:token:{showId}:{userId}` | STRING TTL 10m | 발급한 입장 토큰(`status`가 그대로 반환) |
| `queue:rate:{showId}:{epochSec}` | STRING TTL 3s | 그 초에 입장시킨 수(ADMIT_RATE 상한, 즉시 입장과 admitter가 공유) |
| `queue:shows` | SET | 대기열이 있는 회차(admitter 순회용) |
| `queue:lock:admitter` | STRING TTL 3s | admitter 락(레플리카 중 한 곳만) |
| `queue:initial:{showId}:{userId}` | STRING | 처음 순번(진행률 계산용) |
| `queue:admitted:{showId}:{userId}` | STRING TTL 10m | 유효한 입장 토큰의 `jti` |
| `queue:peak:{showId}` | STRING | 최대 대기 인원 |
| `queue:open:{showId}` | STRING | 오픈 시각(seed가 설정). 이전에는 `QUEUE_NOT_OPEN` |

## seed (`make seed`)

`make seed`(`scripts/seed.sh`)가 seed Job 하나를 만들어 catalog → reservation → queue(오픈 시각) → user 순서로 데이터를 넣습니다. 공연·좌석 값은 `libs/go/kit/seeddata/`에 있고, upsert라 여러 번 실행해도 결과가 같습니다.

### 좌석 배치 (회차마다 1,000석)

| 층·구역 | 행 | 좌석/행 | 좌석 수 | 등급 |
|---|---|---|---|---|
| 1층 A · B · C | A–C | 14 | 3 × 3 × 14 = 126 | VIP |
| 1층 A · B · C | D–G | 14 | 4 × 3 × 14 = 168 | R |
| 1층 A · B · C | H–J | 14 | 3 × 3 × 14 = 126 | S |
| 2층 | A–T | 29 | 20 × 29 = 580 | S |
| 합계 | | | 1,000 | VIP 126 · R 168 · S 706 |

- 1층 좌석 번호 1–14(7번과 8번 사이가 통로)
- 2층 좌석 번호 1–29

### 공연

| # | 공연 | 장르 | 상태 | 회차 | 비고 |
|---|---|---|---|---|---|
| 1 | 겨울 재즈 나이트 | 콘서트 | OPEN, featured | 2027-01-16 19:30, 2027-01-17 17:00 | 가격 VIP 132,000 · R 99,000 · S 77,000. 예매 흐름 시나리오용 |
| 2 | 시간을 건너는 편지 | 뮤지컬 | SOON(openAt = seed 실행일 + 7일 20:00) | 1회 | |
| 3 | 인디 록 페스티벌 2027 | 페스티벌 | SOON(+14일 20:00) | 1회 | |
| 4 | 신년 오케스트라 갈라 | 클래식 | SOLDOUT | 1회 | 좌석 전부 SOLD |
| 5 | 오후 네 시의 방 | 연극 | OPEN | 1회 | |
| 6 | 어쿠스틱 라이브 투어 | 콘서트 | OPEN | 1회 | |
| 7 | 달빛 정거장 | 뮤지컬 | OPEN | 1회 | |
| 8 | 시티팝 리바이벌 | 콘서트 | SOON(+2일 20:00) | 1회 | |

포스터 색·모티프·영문 제목 등 공연별 값은 `libs/go/kit/seeddata/seeddata.go`에 있습니다(화면 디자인 시안과 같은 값).

### 계정

| 이메일 | 역할 | 비밀번호 |
|---|---|---|
| `admin@seatline.local` | admin | `make secrets`가 만들어 `.secrets/accounts/admin`에 저장(gitignore) |
| `demo@seatline.local` | user | 같은 방식(`.secrets/accounts/demo`) |

테스트는 매번 새 계정을 만들고, admin이 필요한 테스트만 위 admin 계정을 사용합니다.

### 초기화 (`make seed-reset`)

부하 테스트나 E2E로 좌석이 팔린 뒤 seed 직후 상태로 되돌립니다. 테스트가 돌고 있지 않을 때 실행합니다.

| 대상 | 처리 |
|---|---|
| payment_db `payments`·`reservation_projection` | 비움 |
| analytics_db 집계 테이블 | 비움 |
| Redis `queue:*` | 비움 |
| reservation_db `reservations`·`reservation_seats` | seed Job(`SEED_RESET=true`)이 삭제 |
| 매진 공연이 아닌 회차의 AVAILABLE이 아닌 좌석 | 같은 seed Job이 AVAILABLE로 변경, version 증가, `event.seats`를 outbox로 발행 |
| 계정, `sent_mails`, outbox 이력 | 유지 |

> [!NOTE]
> catalog 캐시는 `event.seats` 이벤트를 받아 갱신됩니다. DB만 고치면 compacted 토픽의 SOLD가 캐시에 남습니다.

### 데모 화면과 같은 판매 상태 만들기 (`make seed-demo`, 선택)

화면 캡처용 판매 상태를 만듭니다. 일반 테스트 전에는 `make seed-reset`으로 되돌립니다.

- 공연 1의 1회차: 잔여 312석(VIP 18 · R 104 · S 190)
- 공연 1의 2회차: 잔여 541석(VIP 46 · R 87 · S 408)
- 임의 좌석을 SOLD 처리하고 analytics에 같은 수의 판매 기록 추가
