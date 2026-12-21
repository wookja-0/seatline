# Istio 실험 기록

- 일시: 2026-12-19
- 환경: 16GB MacBook, lite 프로필 클러스터
- 매니페스트: `deploy/istio/experiments/`
- 적용·원복: `make experiment NAME=<이름>` / `make experiment-revert NAME=<번호>`
- 측정: `scripts/verify/experiments.sh`, `scripts/verify/canary.sh`

| 실험 | 내용 | 결과 |
|---|---|---|
| E4 | Gateway rate limit 축소 | 예상과 일치 |
| E5 | 결제 승인 장애 주입 | 1차 버그 발견 → 수정 후 일치 |
| E6 | 타임아웃·재시도 | 예상과 일치 |
| E7 | 서킷 브레이커 | 1차 미동작 → 설정 수정 후 일치 |
| E8 | event-catalog canary | 일치(측정 스크립트 수정) |
| E9 | 쿠키 기반 UI canary | 예상과 일치 |

## E4. Gateway rate limit 축소

- **변경**: `/api/queue` local rate limit 버킷 400개(초당 200개) → 40개(초당 20개)
- **예상**: 동시 요청 300건 중 40–60건만 통과, 나머지는 서비스 도달 전 Gateway에서 429
- **결과**: `/api/queue/{show}/stats`에 동시 50개, 총 300건

  | | 200 | 429 |
  |---|---|---|
  | 기본 | 300 | 0 |
  | 실험 | 46 | 254 |
  | 원복 후 | 300 | 0 |

  - 429 응답에 `x-local-rate-limit: true` 헤더
  - 통과 46건 = 초기 버킷 40 + 요청 사이에 충전된 토큰
  - 원복 후 동시 100개·700건: 통과 543, 429 157 (기본 버킷도 정상 동작)
- **확인**
  - [x] 예상과 일치
  - [x] 원복 후 같은 요청 정상
- **정리**: 오픈 시각 대기열 유입은 서비스 코드 수정 없이 Gateway에서 조절 가능. 웹은 429 수신 시 1·2·4초… 백오프로 재시도하므로 사용자에게는 "접속자가 많아요" 안내만 표시

## E5. 결제 승인 장애 주입

- **변경**: payment → mock-pg 승인(`/v1/payments/confirm`)에 50% 3초 지연, 30% 503
  - 보상 흐름 확인용으로 503 100% 버전(`i5-fault-pg-confirm-all`) 별도 실행
- **예상**
  - 약 30%가 `CONFIRM_FAILED`(402), 화면에 "결제 승인에 실패했어요 · 남은 시도 n회"
  - 지연 건은 승인 타임아웃(20초) 안이라 성공
  - 3회 모두 실패 시 예약 취소, 좌석 반환
- **1차 결과: 버그 발견**
  - 실패 8건이 402가 아닌 500으로 종료
  - payment 로그: `SyntaxError: "fault filter abort" is not valid JSON`
  - 원인: Envoy fault 응답은 평문인데 payment의 mock-pg 클라이언트가 오류 본문을 항상 JSON으로 파싱
  - 영향: 결제가 `CONFIRMING`에 멈춤, 화면에 잘못된 오류 안내
  - 조치: `services/payment/src/pg/pg.client.ts`에서 JSON이 아닌 오류 본문을 503으로 처리, 평문 503 통합 테스트 추가, 재배포
- **2차 결과** (20건)
  - 성공 14건, `CONFIRM_FAILED` 6건(30%), 3초 이상 걸린 승인 5건
  - Jaeger: mock-pg 승인 span(`response_flags=FI`) → payment 402 → `payment.failed` 소비까지 한 trace
  - 503 100% 버전: 1·2회 실패에 "남은 시도 2회/1회", 3회째 "결제가 완료되지 않았어요"
  - 예약 `CANCELLED / PAYMENT_FAILED`, `reservation.cancelled` 발행
- **확인**
  - [x] 수정 후 예상과 일치
  - [x] 3회 실패 시 예약 취소·좌석 반환
  - [x] 원복 후 `CONFIRMING` 잔류 결제 0건
- **정리**: 서비스 간 클라이언트는 상대 서비스가 아닌 Envoy가 만든 응답(평문 503 등)도 처리할 수 있어야 함. 장애 주입 없이는 운영에서 처음 발견했을 버그

## E6. 타임아웃·재시도

- **변경**: 승인 요청에 타임아웃 2초, 재시도 2회(5xx, 연결 리셋). mock-pg 승인 실패율 50%
- **예상**
  - 3회 모두 실패할 확률 12.5%(0.5³)
  - `Idempotency-Key`(결제 ID) 덕분에 재시도해도 mock-pg 승인은 결제당 1회
- **결과** (10건)
  - 성공 8건, 실패 2건
  - 재시도 발생 4건(Jaeger에서 mock-pg span 2개 이상)
  - 성공 8건 모두 mock-pg 승인 로그 1건씩 (`503 → 503 → 200` 결제도 승인 1회)
  - 실패 2건: `503 → 503 → 503`, payment span `response_flags=URX`(재시도 한도 초과)
  - Envoy `upstream_rq_retry` 통계는 Istio 기본 수집 범위 밖이라 0 → 재시도 횟수는 trace로 집계
- **확인**
  - [x] 예상과 일치(실패 2/10, 기대값 1.25/10의 표본 오차 범위)
  - [x] 재시도해도 승인 1회
  - [x] 원복 후 실패율 0, 같은 요청 정상
- **정리**: 일시적 5xx는 메시 재시도로 흡수 가능. 단 재시도 대상 API는 멱등이어야 하고, 상대 서비스 부하는 최대 3배

## E7. 서킷 브레이커(outlier detection)

- **변경**: 같은 Service 뒤에 mock-pg 파드 1개 추가, 이 파드만 승인 100% 실패. outlier detection은 연속 5xx 3회 → 30초 제외
- **예상**: 고장 파드로 간 승인이 3회 연속 실패하면 제외, 이후 정상 파드로만 전달
- **1차 결과: 제외 안 됨**
  - 20건 중 6건(약 1/3) 실패, `ejections_enforced_total` 0
  - 원인: 고장 파드도 세션 생성(`/v1/sessions`)은 성공. payment → mock-pg가 Envoy 클러스터 하나라서 성공 응답이 섞일 때마다 연속 실패 카운터 초기화
  - 설정 자체(연속 5xx 3회, enforcing 100%)는 Envoy에 정상 반영돼 있었음
  - 조치
    - 승인 경로만 subset `confirm`으로 보내는 메시 VirtualService 추가, outlier detection을 이 subset에 적용
    - payment 사이드카에 `proxyStatsMatcher`(outlier_detection, upstream_rq_retry) 추가
- **2차 결과** (20건)
  - 고장 파드로 간 3건만 402, 나머지 17건 성공
  - payment 사이드카 통계: `ejections_enforced_consecutive_5xx: 1`, `ejections_active: 1`
- **확인**
  - [x] 설정 수정 후 예상과 일치
  - [x] 원복 후 추가 파드·DestinationRule 삭제, 같은 요청 정상
- **정리**: outlier detection은 "Envoy 클러스터 × 호스트" 단위로 집계. 특정 API만 망가지는 부분 장애는 해당 API를 별도 subset으로 분리해야 격리 가능. E6 재시도와 함께 쓰면 제외 전 실패 3건도 사용자에게 노출되지 않음

## E8. event-catalog canary

- **변경**: event-catalog v2(같은 이미지, `APP_VERSION=v2`) 배포, Gateway VirtualService 가중치 10% → 50% → 100%
- **예상**: 응답 헤더 `x-catalog-version: v2` 비율이 가중치 ±5%p 이내
- **결과**

  | 가중치 | 요청 수 | v2 비율 |
  |---|---|---|
  | 10% | 200 | 15.5% |
  | 10% | 3,200(재측정 합계) | 11.4% |
  | 50% | 200 | 53% |
  | 100% | 200 | 100% |
  | 원복 후 | 200 | 0% |

  - 10% 1차 측정 15.5%를 `canary.sh`가 정수 내림으로 15%로 통과 처리 → 스크립트 수정, 표본 늘려 재측정
  - 재측정 11.4%: 기대보다 약 1.4%p 높음(표준편차 약 0.5%p)
- **확인**
  - [x] 모든 단계 ±5%p 이내
  - [x] 원복 후 v2 0%
- **정리**: Gateway 경로와 메시 내부 호출 양쪽에 가중치 필요(Gateway가 고른 목적지에는 메시 VirtualService 미적용). 비율 검증 시 표본 수 함께 기록, 정밀하게 볼 때는 Prometheus `istio_requests_total`의 `destination_version`으로 교차 확인

## E9. 쿠키 기반 UI canary

- **변경**: web v2 배포. `canary=1` 쿠키가 있으면 항상 v2, 없으면 가중치 0% → 10% → 100%
- **예상**: 쿠키 있으면 가중치와 무관하게 v2, 없으면 가중치 ±5%p 이내
- **결과** (푸터의 `web v1` / `web v2`로 판별)
  - 0%: 쿠키 없음 v2 0/200, 쿠키 있음 v2 20/20
  - 10%: 19/200(9.5%)
  - 100%: 200/200
  - 원복 후: 0/200
  - 브라우저: 쿠키 설정 후 공연 상세 이동·새로고침에도 v2 유지
- **확인**
  - [x] 예상과 일치
  - [x] 원복 후 v2 0%
- **정리**: 쿠키 조건 route를 가중치 route보다 앞에 두면 내부 사용자만 먼저 새 UI 확인 가능. 가중치 단계에서는 요청마다 버전이 바뀔 수 있으므로(세션 고정 없음) v1·v2가 같은 API 계약과 정적 파일을 공유해야 함
