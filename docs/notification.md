# 알림 (notification, Mailpit)

notification은 예매·결제 이벤트를 받아 메일 4종(M1–M4)을 보내고, 같은 이벤트가 여러 번 와도 메일은 한 통만 보냅니다. 로컬에서는 모든 메일이 Mailpit으로 갑니다. 이 문서에서는 수신자 조회, 실패 처리(DLQ), 테스트 방법도 함께 다룹니다.

## 구성

```
Kafka(reservation.*, payment.refunded) ─▶ notification ──HTTP(내부)──▶ user  (수신자 이메일 조회)
                                              │
                                              ├──SMTP 1025──▶ Mailpit (data ns, 메시 밖)
                                              ├──HTTPS──────▶ Slack 웹훅 (선택, 기본 꺼짐)
                                              └──실패 3회────▶ notification.dlq
```

## 메일 종류

| ID | 트리거 이벤트 | 조건 | 제목 | 본문 핵심 |
|---|---|---|---|---|
| M1 예매 확정 | `reservation.confirmed` | — | `[seatline] 예매가 확정됐어요 · {공연명}` | 예매번호, 공연명, 일시(KST), 공연장, 좌석, 결제 금액, 입장 코드, 내 예매 링크 |
| M2 결제 실패로 취소 | `reservation.cancelled` | `reason=PAYMENT_FAILED` | `[seatline] 결제가 완료되지 않아 예매가 취소됐어요` | 공연명, 좌석, "청구된 금액은 없어요", 다시 예매 링크 |
| M3 선점 만료 | `reservation.cancelled` | `reason=EXPIRED` | `[seatline] 선점 시간이 지나 예매가 취소됐어요` | 공연명, 좌석, "청구된 금액은 없어요", 다시 예매 링크 |
| M4 환불 완료 | `payment.refunded` | — | `[seatline] 환불이 완료됐어요 · {공연명}` | 예매번호, 환불 금액, 환불 수단(테스트 카드 •••• 0000), 환불 시각(KST) |

- 발송 없음: `reservation.cancelled`의 `reason=REFUNDED`(M4가 대신함), `USER_CANCELED`(결제 전 사용자가 직접 취소)
- 보내는 사람: `seatline <no-reply@seatline.local>`
- 링크 기준 주소: `PUBLIC_BASE_URL`(기본 `http://localhost`)

## 템플릿

- 위치: `services/notification/src/templates/{M1..M4}.{subject,html,txt}.hbs`(Handlebars)
- HTML과 텍스트 본문을 함께 발송(multipart/alternative)
- HTML 레이아웃: 표 기반 단순 구조
  - 바깥 600(배경 `#F7F8FA`), 카드 560 흰색, 브랜드 색 `#D92D20`
  - 글꼴 `-apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`(메일 클라이언트에서는 웹 폰트를 믿을 수 없음)
- 문구: 해요체, 청구 여부 명시
- 표기: 시간 `2027.01.16(토) 19:30 KST`, 금액 `198,000원`(web과 같은 표기, notification에 같은 포맷 함수)
- 헤더: `X-Seatline-Event-Id: {이벤트 id}`, `X-Seatline-Mail: M1`. 테스트가 이 헤더로 메일을 찾음

## 수신자 조회

이벤트에는 `userId`만 있으므로 notification이 user 서비스 내부 API로 이메일을 조회합니다.

- 요청: `GET http://user.seatline:8080/internal/users/{userId}` → `{ "id", "email", "name" }`
- 권한: Istio `AuthorizationPolicy`로 `/internal/*`는 notification 서비스 계정만 허용([istio.md](istio.md) 시나리오 3). Gateway(VirtualService)는 `/internal/*`를 외부로 노출하지 않음
- 캐시: notification 메모리에 5분(LRU 1,000건)
- user가 404면 재시도 없이 DLQ로 보냄(사유 `USER_NOT_FOUND`)

## 처리 순서와 멱등성

1. 이벤트 수신 → inbox 테이블(`processed_events`)에 이벤트 id가 있으면 건너뜀
2. 메일 종류 결정(위 표). 보낼 필요가 없으면 inbox에 기록하고 종료
3. 수신자 조회 → 템플릿 렌더 → SMTP 발송
4. 성공 시 `sent_mails(event_id PK, mail_type, to, message_id, sent_at)`와 inbox에 기록
5. 실패 시 지수 백오프(1초, 4초, 16초)로 3회 재시도. 그래도 실패하면 `notification.dlq`에 원본 이벤트 + `error`, `attempts`, `failedAt`을 발행하고 inbox에 기록(파티션이 막히지 않게)

- 컨슈머 그룹 `notification-mailer`. 오프셋은 4단계 또는 5단계가 끝난 뒤 커밋

> [!IMPORTANT]
> 같은 이벤트로 보내는 메일은 최대 1통입니다. 재전달이나 재처리가 있어도 `sent_mails`와 inbox로 중복을 막습니다.

## DLQ 재처리

- `make dlq-replay`: `notification.dlq`의 메시지를 원래 토픽 형식으로 notification에 다시 넣음(`scripts/ops/dlq-replay.sh`, `--dry-run` 지원)
- 재처리할 이벤트 id는 inbox에서 지운 뒤 전송
- DLQ 유입은 Grafana 알림 대상([observability.md](observability.md))

## Slack (선택)

- `SLACK_WEBHOOK_URL`이 비어 있으면 Slack 발송 안 함(기본)
- 값이 있으면 M1·M4를 한 줄 요약으로 함께 발송
- Slack 실패는 메일 성공에 영향 없음(로그만 남김)
- 웹훅 URL은 Secret으로만 보관, 커밋 금지

## 환경변수

| 이름 | 기본값 | 설명 |
|---|---|---|
| `SMTP_HOST` | `mailpit.data.svc` | |
| `SMTP_PORT` | `1025` | Mailpit SMTP |
| `SMTP_FROM` | `seatline <no-reply@seatline.local>` | |
| `PUBLIC_BASE_URL` | `http://localhost` | 메일 속 링크 기준 |
| `USER_SERVICE_URL` | `http://user.seatline:8080` | |
| `MAIL_RETRY_DELAYS_MS` | `1000,4000,16000` | |
| `SLACK_WEBHOOK_URL` | (빈 값) | |

## Mailpit

| 항목 | 내용 |
|---|---|
| 배포 | `deploy/data/mailpit.yaml`, 이미지 `axllent/mailpit` |
| 포트 | SMTP `1025`, 웹 UI·API `8025` |
| 설정 | `MP_MAX_MESSAGES=5000`, 인증 없음(로컬 전용), probe `/readyz` |
| 위치 | 메시 밖(`data` ns). notification → Mailpit은 평문 SMTP |
| 웹 UI | `kubectl -n data port-forward svc/mailpit 8025:8025` → `http://localhost:8025` |

## 테스트

### 메일 확인 도구 (`scripts/lib/mailpit.sh`)

| 함수 | 하는 일 | Mailpit API |
|---|---|---|
| `mailpit_clear` | 메일함 비우기(시나리오 시작 전) | `DELETE /api/v1/messages` |
| `mailpit_wait <to> <mailType> <timeoutSec>` | 수신자·종류로 메일이 올 때까지 1초 간격 조회(기본 20초) | `GET /api/v1/search?query=to:"<to>"` + 헤더 확인 `GET /api/v1/message/{ID}/headers` |
| `mailpit_count <to> <mailType>` | 건수 | 같은 search |
| `mailpit_body <id>` | 텍스트 본문 | `GET /api/v1/message/{ID}` |

클러스터 밖에서 port-forward(`127.0.0.1:8025`)로 호출합니다. port-forward가 없으면 함수가 직접 띄우고 끝날 때 정리합니다.

### 테스트 목록

| ID | 종류 | 내용 | 기대 |
|---|---|---|---|
| N1 | 단위 | 이벤트·사유 → 메일 종류 결정표 | 위 "메일 종류" 표와 일치, REFUNDED·USER_CANCELED는 발송 없음 |
| N2 | 단위 | 템플릿 렌더 | 제목·본문에 공연명, 좌석, KST 시각, 금액 포맷, 링크, 헤더 2개 포함. 빈 값 없음 |
| N3 | 통합(testcontainers: Kafka, Postgres, Mailpit 컨테이너, user API 목) | M1 발송 | Mailpit에 1통, 수신자·제목·헤더 일치 |
| N4 | 통합 | 같은 이벤트 2번 전달 | 메일 1통 |
| N5 | 통합 | Mailpit 중지 후 이벤트 | 3회 재시도 후 `notification.dlq` 1건(`attempts=3`), 파티션 다음 메시지는 정상 처리 |
| N6 | 통합 | user API 404 | 재시도 없이 DLQ(`USER_NOT_FOUND`) |
| N7 | 통합 | `make dlq-replay` | Mailpit 복구 후 재처리하면 메일 1통, DLQ 이벤트는 재처리 표시 |
| N8 | 클러스터(`scripts/verify/saga.sh`) | 실제 예매 → 확정 | `mailpit_wait` 20초 안에 M1 |
| N9 | 클러스터 | 결제 3회 실패, 선점 만료, 환불 | 각각 M2, M3, M4 1통 |
| N10 | 클러스터 | Istio: 다른 서비스에서 `/internal/users/*` 호출 | 403 |
| N11 | E2E(S3, S5, S7, S11) | 브라우저 흐름 뒤 메일 확인 | `mailpit_wait`로 확인, 필요하면 Mailpit UI 스크린샷 |
| N12 | 부하 | 확정 이벤트 대량 발생 | consumer lag 증가 → KEDA가 notification 확장, 이후 모든 메일 1통씩(중복·누락 0) |
