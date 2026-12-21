# 웹 프런트엔드

Next.js 프론트엔드의 구성, 인증, 화면과 경로, 오류 처리 UX, 디자인 기준을 정리한 문서입니다.

## 기본 구성

| 항목 | 내용 |
|---|---|
| 스택 | Next.js App Router, TypeScript, Tailwind CSS. 서버 상태는 TanStack Query로 관리(폴링 포함) |
| 빌드·실행 | `output: "standalone"`, `node:<LTS>-slim` 이미지에서 `PORT=8080` |
| 서빙 | **같은 origin**. Istio가 `/`는 web, `/api/*`는 각 서비스로 보내므로 CORS 설정 불필요 |
| API 호출 | 브라우저에서 `/api/...`로 직접 호출 |
| 헬스체크 | `app/healthz/route.ts`(`/healthz`). `/api/*`는 Istio가 서비스로 보내므로 사용하지 않음 |
| 로그 | 요청마다 JSON 접근 로그(`proxy.ts`). `trace_id`는 Envoy가 넘기는 W3C `traceparent`에서 추출 |

## 인증

- 로그인 응답의 access token을 메모리와 `sessionStorage`에 두고 `Authorization: Bearer` 헤더로 전송(실습용 단순화)
- 개선안(선택): httpOnly 쿠키 + Istio `RequestAuthentication`의 `fromCookies`

## 화면

| 경로 | 화면 | 호출 API | 동작 |
|---|---|---|---|
| `/` | 공연 목록 | `GET /api/events`, `GET /api/events?featured=true` | 카드 그리드, 예매 오픈 시각(KST 표시) |
| `/events/[id]` | 공연 상세, 회차 선택 | `GET /api/events/{id}`, `GET /api/queue/{showId}/stats` | 회차를 고르면 대기열로 이동 |
| `/login`, `/signup` | 로그인, 가입 | `POST /api/auth/login`, `POST /api/users` | 로그인 후 원래 페이지로 복귀(`?next=`) |
| `/shows/[id]/queue` | **대기열** | `POST /api/queue/{showId}/enter`, `GET /api/queue/{showId}/status` | 2초 폴링, 내 순번과 예상 대기 시간 표시. 입장이 허용되면 admission token을 저장하고 좌석 화면으로 이동 |
| `/shows/[id]/seats` | **좌석 맵** | `GET /api/shows/{id}/seats?zone=`, `POST /api/reservations` | 구역 선택, 좌석 상태별 색상 그리드, 3초 폴링. 좌석 선택 후 예약 요청(`X-Admission-Token` 포함) → 성공하면 `/checkout/[reservationId]` |
| `/checkout/[reservationId]` | **결제 수단 선택** | `GET /api/reservations/{id}`, `POST /api/payments` | 주문 요약, 선점 남은 시간, 결제 수단(카드·간편결제·계좌이체), 약관 동의. [결제하기] → `checkoutUrl`로 이동. `RESERVATION_NOT_READY`면 1초 간격 자동 재시도. 실패하고 돌아온 경우 사유와 남은 시도 횟수 표시 |
| `/pg/checkout/[sessionId]` | 가짜 PG 결제창 (mock-pg가 서빙, web 아님) | — | 가맹점명, 금액, 수단 확인, [승인]·[취소], E2E용 테스트 결과 선택 |
| `/payments/success` | 승인 처리 중 (화면 전환용) | `POST /api/payments/confirm` | URL의 `paymentId`, `pgToken`, `amount`로 승인 요청 후 `/reservations/[id]`로 `replace` 이동(뒤로 가기로 재요청 방지) |
| `/payments/fail` | 결제 실패 | `POST /api/payments/{id}/fail` | 실패 기록 후 `/checkout/[reservationId]?failed=<code>`로 이동 |
| `/reservations/[id]` | 결제 결과·티켓 | `GET /api/reservations/{id}` | 1초 폴링. 처리 단계 타임라인, 선점 남은 시간. CONFIRMED면 티켓, CANCELLED면 사유와 다시 고르기 |
| `/me/reservations` | 내 예매 내역 | `GET /api/reservations`, `DELETE /api/reservations/{id}` | 관람 예정 카드, 취소·만료 내역 표. HELD인 예약은 [이어서 결제] 버튼(남은 시간 표시), CONFIRMED는 [예매 취소] 버튼(환불 안내 후 확인) |
| `/admin` | 판매 현황 | `GET /api/analytics/shows/{id}/sales`, `GET /api/analytics/shows/{id}/hourly`, `GET /api/queue/{showId}/stats` | 공연별 판매량, 시간대별 예매 막대(div 막대, 차트 라이브러리 없음). `role=admin` 클레임이 있어야 접근 가능 |

> [!NOTE]
> 결제창(`/pg/...`)도 같은 origin이라 예매부터 결제 승인까지 한 브라우저 컨텍스트에서 이어집니다.

## 오류 처리 UX

상태 코드별 기본 처리:

| 상태 | 화면 처리 |
|---|---|
| 401 (`UNAUTHENTICATED` 포함) | `/login?next=`로 이동 |
| 403 (`FORBIDDEN` 포함, `ADMISSION_EXPIRED` 제외) | 403 화면. 다른 사람의 예약·결제, admin 아닌 사용자의 `/admin` |
| 429 (`RATE_LIMITED` 포함) | InlineAlert warning "접속자가 많아요. 잠시 후 자동으로 다시 시도해요." 후 `Retry-After` 또는 지수 백오프(1·2·4·8초, 최대 30초)로 재시도 |
| 5xx (`INTERNAL` 포함) | 페이지 로드 실패는 5xx 화면(`app/error.tsx`, [다시 시도]). 버튼 동작 중 실패는 토스트 "잠시 문제가 생겼어요. 다시 시도해 주세요." Istio 장애 주입 결과를 화면에서 확인 가능 |

오류 코드별 처리:

| 상태·코드 | 화면 처리 |
|---|---|
| 400 `VALIDATION_FAILED` | 폼은 `details.fields`를 필드 아래 문구로, 그 외에는 토스트 "입력값을 확인해 주세요" |
| 400 `TOO_MANY_SEATS` | 화면에서 미리 막으므로 정상 흐름에서는 없음. 받으면 선택 요약에 한도 문구 |
| 401 `INVALID_CREDENTIALS` | 로그인 폼 아래 "이메일 또는 비밀번호가 맞지 않아요." |
| 402 `CONFIRM_FAILED` | `/checkout/{id}?failed=CONFIRM_FAILED`(ReturnAlert) |
| 403 `ADMISSION_EXPIRED` | 대기열로 되돌림 |
| 404 `NOT_FOUND` | 404 화면 |
| 404 `NOT_IN_QUEUE` | 대기열 화면에서 자동으로 `enter` 다시 호출 |
| 409 `SEAT_NOT_AVAILABLE` | 토스트를 띄우고 좌석 맵 갱신 |
| 409 `RESERVATION_NOT_READY` | 화면 표시 없이 `Retry-After`만큼 기다렸다 재시도(최대 5회) |
| 409 `HOLD_EXPIRED` | `/payments/success`에서 받으면 결과 화면의 만료 상태("선점 시간이 지나 예매가 취소됐어요", 청구 없음)로, 결제 수단 화면에서 받으면 상단 안내와 [좌석 다시 고르기] |
| 409 `PAYMENT_IN_PROGRESS` | 진행 중인 결제창으로 이동 |
| 409 `EMAIL_TAKEN` | 이메일 필드 아래 "이미 가입된 이메일이에요." |
| 409 `ACTIVE_HOLD_EXISTS` | 토스트 "이미 선점한 좌석이 있어요" 후 `/checkout/{details.reservationId}`로 이동 |
| 409 `QUEUE_NOT_OPEN` | 상세 화면으로 돌아가 토스트 "아직 예매가 열리지 않았어요. {오픈 시각} 오픈" |
| 409 `HOLD_TOO_SHORT` | 결제 버튼 비활성 + "선점 시간이 얼마 남지 않아 결제를 시작할 수 없어요" |
| 409 `NOT_CANCELLABLE` | 토스트 "지금은 취소할 수 없어요. 결제 확인이 끝난 뒤 다시 시도해 주세요." |
| 422 `AMOUNT_MISMATCH` | "결제 정보가 올바르지 않아요" 안내, 결제 수단 화면으로 |

## UI 버전 표시

- 모든 페이지 푸터에 `APP_VERSION`(v1, v2) 표시
- canary 실습에서 어느 버전이 응답했는지 바로 확인할 수 있게 표시

## E2E 테스트

- 위치: `web/e2e/`(Playwright)
- 시나리오: [testing.md](testing.md) 표(S1–S16)

## 디자인

- 토큰: `web/app/globals.css`(Tailwind v4 `@theme`, 색·글꼴·반경·그림자)
- 컴포넌트: `web/components/ui/`(공통 UI), `web/components/pages/`(화면별)
- 문구: 해요체, 짧게. 오류는 일어난 일 + 지금 할 수 있는 것, 돈이 관련되면 청구 여부 명시(`청구된 금액은 없어요`). 느낌표·이모지·"죄송합니다" 금지
- 화면 캡처: [demo.md](demo.md)
