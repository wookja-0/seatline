# 테스트와 검증

테스트 계층과 실행 방법, 클러스터 검증 스크립트 규칙, 브라우저 E2E 시나리오를 정리한 문서입니다.

## 테스트 계층

| 계층 | 도구 | 위치 | 실행 |
|---|---|---|---|
| 단위 | Go `testing`, jest, pytest, Vitest | 각 서비스 안 (`*_test.go`, `*.spec.ts`, `tests/`) | `make test SVC=<svc>` |
| 통합 | testcontainers (Postgres, Redis, Kafka) | 각 서비스의 `integration/` | `make test-int SVC=<svc>` |
| 계약 | 이벤트 JSON Schema, OpenAPI 비교 | `api/events/`, `api/openapi/` + 서비스별 계약 테스트 | `make contract` |
| 부하 | k6 | `load-test/` | `make loadtest` ([operations.md](operations.md)) |
| 메일 | Mailpit API | `scripts/lib/mailpit.sh` | 통합·클러스터·E2E에서 공통 사용 ([notification.md](notification.md)) |
| 기능 검증 (클러스터) | curl, `kubectl`, Kafka 콘솔 컨슈머 | `scripts/verify/<feature>.sh` | `make verify FEATURE=<feature>` |
| E2E 회귀 | Playwright Test | `web/e2e/` | `make e2e` (`cd web && npx playwright test`) |

- 통합 테스트: 실제 클러스터 없이 실행. 클러스터가 필요한 검증은 `scripts/verify/`에 작성
- 결과 기록: 테스트마다 ID를 붙이고 결과를 `artifacts/results/<ID>.json`으로 저장. 셸 스크립트는 공통 함수 `scripts/lib/result.sh record <ID> PASS|FAIL <근거...>`, 언어별 테스트는 리포터가 같은 형식으로 기록

### 테스트 ID

테스트 이름과 검증 스크립트 출력에 붙는 ID의 접두어입니다. 예: Go `TestRV3_…`, jest `it('[PY4] …')`, pytest `test_a2_…`, 스크립트 `check SYNC1 …`.

| 접두어 | 영역 | 실행 위치 |
|---|---|---|
| PL | 플랫폼(클러스터, Kafka, Istio, 데이터, 관측 도구, `make host`·`make doctor`) | `scripts/verify/platform.sh` |
| SV | 서비스 공통(헬스 체크, 오류 형식, 로그, 시각, 이미지) | 단위 테스트, `scripts/verify/services.sh`, `sync-api.sh` |
| CF | 설정·매니페스트([config.md](config.md) "테스트") | `scripts/verify/services.sh`, `manifests.sh`, 서비스 테스트 |
| AU | 인증·user | user 통합 테스트, `scripts/verify/auth.sh`, `sync-api.sh` |
| SEC | 보안([security.md](security.md)) | 서비스 테스트, `scripts/verify/security.sh`·`auth.sh` 등, `make secret-scan` |
| C | 공연·좌석(event-catalog) | event-catalog 테스트, `scripts/verify/catalog.sh`, `sync-api.sh` |
| Q | 대기열 | queue 통합 테스트 |
| RV | 예약 | reservation 통합 테스트, `scripts/verify/reservation-sync.sh`, `sync-api.sh`, `oversell.sh` |
| SYNC | 동기 예약 흐름(가입 → 예약 → 좌석 지도 반영) | `scripts/verify/reservation-sync.sh` |
| R | 경쟁 조건 R1–R8([domain-flows.md](domain-flows.md)) | reservation·payment 통합 테스트 |
| PY | 결제(payment) | payment 통합 테스트 |
| PG | 가짜 PG(mock-pg) | mock-pg 테스트 |
| X | 선점 만료(expiry-worker) | expiry-worker 통합 테스트, `scripts/verify/saga.sh` |
| N | 알림([notification.md](notification.md) "테스트") | notification 테스트, `scripts/verify/saga.sh`, `istio.sh`, `keda.sh` |
| A | 판매 집계(analytics) | analytics pytest, `scripts/verify/admin.sh` |
| K | 계약(이벤트 스키마, OpenAPI) | `make contract` |
| I | Istio 시나리오 1–9([istio.md](istio.md)) | `scripts/verify/auth.sh`, `istio.sh`, Istio 실험 |
| O | 관측성([observability.md](observability.md)) | `scripts/verify/observability.sh`, `alerts.sh`, `keda.sh` |
| L | 부하 | `make loadtest` |
| G | GitOps·KEDA | `scripts/verify/gitops.sh`, `keda.sh` |
| S | 브라우저 시나리오 S1–S16(아래 "시나리오") | `web/e2e/`, `make e2e` |
| D | 화면 세부 동작(승인 지연 안내, 만료 결과 화면, 취소 대화상자 등) | `web/e2e/` 일부 spec |

테스트가 아닌 번호도 있습니다. M1–M4는 메일 종류([notification.md](notification.md)), E4–E9는 Istio 실험 기록([experiments.md](experiments.md)), U1–U7은 직접 해야 하는 호스트 준비([local-setup.md](local-setup.md))입니다.

### 전체 검증 (`make verify-all`)

클러스터 검증 스크립트를 아래 순서로 실행합니다. 앞 단계가 실패해도 끝까지 돌고, 마지막에 실패 목록을 출력합니다.

```
platform → services → auth → catalog → reservation-sync → sync-api → saga(결제·mock-pg·만료·메일 포함)
→ istio → security → observability → queue → admin → oversell
```

나머지 스크립트(`alerts`, `canary`, `experiments`, `gitops`, `keda`, `manifests`)는 이 순서에 없으므로 `make verify FEATURE=<이름>`으로 따로 실행합니다.

서비스 단위의 결제·PG·만료·알림·집계 규칙은 통합 테스트(`make test-int`)와 `make contract`가 맡습니다.

## 기능 단위 검증

클러스터 검증 스크립트(`scripts/verify/<feature>.sh`)의 작성 규칙입니다.

| 항목 | 규칙 |
|---|---|
| 셸 옵션 | `set -euo pipefail` |
| base URL | `${BASE_URL:-http://localhost:${HTTP_PORT:-80}}` |
| 테스트 계정 | 실행마다 새로 생성(`e2e+$(date +%s)@example.com`) |
| 예약 | 먼저 대기열에 들어가 입장 토큰 발급(`scripts/lib/http.sh`의 `admit_token`, `hold_seats`가 자동 처리). 입장 토큰 없이 예약하면 403 `ADMISSION_EXPIRED` |
| `check()` | 각 검증 함수를 하위 셸에서 `set -e`를 켠 채 실행. 조건문 안에서 부르면 `set -e`가 꺼져 중간 실패가 묻히기 때문 |
| Kafka 확인 | `kubectl -n kafka exec` + `kafka-console-consumer.sh --from-beginning --timeout-ms`로 이벤트 도착 확인 |
| 종료 코드 | 성공 시 exit 0, 실패 시 깨진 기준을 한 줄 출력 후 exit 1 |

## 브라우저 E2E (Playwright Test)

회귀 테스트는 `web/e2e/*.spec.ts`에 있고 `make e2e`로 실행합니다.

### 시나리오

메일 M1–M4는 [notification.md](notification.md) "메일 종류"를 참고하세요.

| ID | 시나리오 | 기대 결과 |
|---|---|---|
| S1 | 회원가입 → 로그인 → 새로고침 후 로그인 유지 | 헤더에 사용자 이름, 401 없음 |
| S2 | 목록 → 상세 → 회차 선택 → 좌석 2개 선택 → 예약 | 예약 생성, 좌석 선점 표시 |
| S3 | S2 → 결제 수단 선택 → 결제창 [승인] | 승인 처리 후 결과 화면이 확정·티켓으로 전환, Mailpit에 M1 1통(`mailpit_wait`) |
| S4 | 결제창 테스트 결과 "카드 거절" | 결제 수단 화면으로 돌아와 사유와 "남은 시도 2회" 표시, 좌석은 계속 선점 |
| S5 | S4를 3번 반복 | 3번째에 "결제가 완료되지 않았어요", 좌석이 다시 선택 가능, 내 예매에 "결제 3회 실패", Mailpit에 M2 1통 |
| S6 | 결제창 [취소] | 결제 수단 화면으로 돌아와 다시 결제 가능 |
| S7 | `HOLD_TTL=30s`, `EXPIRY_INTERVAL=5s`, 결제창을 연 채 40초 대기 후 [승인] | 결과 화면 "선점 시간이 지나 예매가 취소됐어요"·"청구된 금액은 없어요", mock-pg 승인 0건, 내 예매에 "만료", Mailpit에 M3 1통 |
| S8 | 결제창을 닫고 선점 시간 경과 | 결제 시도 EXPIRED, 예약 "만료", Mailpit에 M3 1통 |
| S9 | S3 직후 `/payments/success` URL 새로고침 | 같은 결과 화면, mock-pg 승인 1건(중복 승인 없음) |
| S10 | successUrl의 `amount`를 바꿔 접속 | "결제 정보가 올바르지 않아요", 승인 없음 |
| S11 | 내 예매에서 확정 건 취소 | 확인 대화상자 → 상태 "취소됨"·사유 "환불 완료", 좌석 다시 열림, Mailpit에 M4 1통 |
| S12 | 좌석 선택 후 결제 수단 화면을 떠났다가 내 예매에서 [이어서 결제] | 같은 예약으로 결제창 진입, 남은 시간 유지 |
| S13 | 대기열 진입 → 순번 감소 → 입장 → 좌석 (k6로 대기자 300명을 미리 넣고 시작) | 순번이 줄고 입장 후 좌석 화면, 새로고침해도 순번 유지 |
| S14 | 입장 토큰 없이 좌석 URL 직접 접근 | 대기열로 되돌아감 |
| S15 | 쿠키 `canary=1` 유무로 접속 | 푸터 `web v2` / `web v1` |
| S16 | payment → mock-pg 승인 구간 장애 주입 중 결제 | 재시도 안내, 화면 깨짐 없음. 3회째 실패 시 보상 화면 |

### 결제 시나리오 준비

- 결제 결과: 가짜 결제창(`/pg/checkout/...`)의 **테스트 결과 선택**으로 승인, 카드 거절, 한도 초과 지정
- 무작위 실패율(`CONFIRM_FAIL_RATE`): E2E에서는 0. Istio 장애 주입 시나리오에서만 사용
- 선점 만료(S7, S8): `make deploy OVERRIDES=test SVC=reservation,expiry-worker,payment,web`(HOLD_TTL 30s, 만료 주기 5s, 결제 시작 최소 남은 시간 5s)으로 띄운 뒤 실행
- 승인 건수 확인: mock-pg `GET /v1/payments/{id}` 또는 mock-pg 메트릭

Istio 실험 시나리오는 실험을 적용한 상태에서만 돌고, 환경 변수가 없으면 건너뜁니다. 끝나면 `make experiment-revert NAME=i5|i9`로 되돌립니다.

| 시나리오 | 실험 (`make experiment NAME=`) | 실행 |
|---|---|---|
| S15 | `i9-canary-web-0` | `E2E_CANARY=1 npx playwright test s15-ui-canary` |
| S16 | `i5-fault-pg-confirm` | `E2E_FAULT=random`(실패하면 재시도 안내, 성공하면 확정) |
| S16 | `i5-fault-pg-confirm-all`(503 100%) | `E2E_FAULT=all`(3번 실패 → 보상 화면) |

### 서비스 테스트로 검증하는 경쟁 조건

[domain-flows.md](domain-flows.md)의 경쟁 조건 R1–R8은 브라우저와 별개로 서비스 테스트로 검증합니다. 특히 R1(승인과 만료 동시),
R3(승인 멱등), R6(reconciler)은 브라우저로 재현하기 어려워 통합 테스트가 기준입니다.

### 셀렉터 규칙

- `data-testid`: 버튼, 입력, 상태 뱃지, 좌석에 부여. 예: `seat-B-D-9`, `reservation-status`, `queue-rank`, `checkout-pay`, `pg-approve`, `pg-test-outcome-{approve|declined|limit}`
- 회귀 테스트는 `data-testid`와 role 우선. 텍스트 셀렉터는 화면 문구가 바뀌면 깨짐

