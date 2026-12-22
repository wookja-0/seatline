# 데모

seatline의 주요 화면과 운영 도구를 모았습니다. 모든 스크린샷과 GIF는 로컬 k3d 클러스터에서 실제로 실행한 화면입니다.

[예매 흐름](#예매-흐름) · [API 문서](#api-문서) · [Istio](#istio) · [관측성](#관측성) · [GitOps·오토스케일링](#gitops오토스케일링) · [부하 테스트](#부하-테스트)

> [!NOTE]
> 터미널 블록은 실제 실행 출력이며, `#` 뒤 설명만 덧붙였습니다.

## 예매 흐름

### 정상 예매

가입 → 공연 선택 → 대기열 → 좌석 선택 → 결제 → 티켓 → 로그아웃까지의 전체 흐름입니다.

![정상 예매 흐름](demo/gif/01-booking.gif)

| 홈 | 공연 상세 | 좌석 선택 |
|---|---|---|
| ![홈](demo/img/home.png) | ![공연 상세](demo/img/event.png) | ![좌석 선택](demo/img/seats.png) |
| **결제 수단** | **가짜 PG 결제창** | **예매 완료(티켓)** |
| ![결제 수단](demo/img/checkout.png) | ![가짜 PG 결제창](demo/img/mockpg.png) | ![예매 완료](demo/img/result-confirmed.png) |
| **내 예매** | **사용자 메뉴** | |
| ![내 예매](demo/img/my-reservations.png) | ![사용자 메뉴](demo/img/user-menu.png) | |

### 결제 실패와 좌석 반환

결제창에서 "카드 거절"을 고르면 결제 수단 화면으로 돌아가 남은 시도 횟수를 보여 줍니다. 3번째 실패에서 예약이
취소되고 좌석이 다시 풀리며, 실패 안내 메일이 발송됩니다(Saga 보상).

![결제 실패 흐름](demo/gif/02-payment-fail.gif)

| 거절 후 안내 | 3회 실패 결과 |
|---|---|
| ![카드 거절 후 안내](demo/img/checkout-declined.png) | ![3회 실패 결과](demo/img/result-failed.png) |

### 예매 취소와 환불

확정된 예매를 내 예매에서 취소하면 PG 환불 후 좌석이 다시 열리고 환불 메일이 발송됩니다.

![취소·환불 흐름](demo/gif/03-cancel-refund.gif)

| 취소 확인 | 환불 완료 |
|---|---|
| ![취소 확인 대화상자](demo/img/cancel-dialog.png) | ![환불 완료](demo/img/refunded.png) |

### 대기열

k6로 대기자 2,000명을 먼저 넣어 둔 상태에서 진입합니다. 순번이 줄어들다가 입장이 허용되면 좌석 화면으로
넘어갑니다. 입장 토큰은 RS256으로 서명하고, 초당 입장 인원을 제한합니다.

![대기열 흐름](demo/gif/04-queue.gif)

| 대기 중 | 입장 후 좌석 |
|---|---|
| ![대기 중](demo/img/queue-waiting.png) | ![입장 후 좌석 화면](demo/img/queue-admitted-seats.png) |

### 관리자 판매 현황

| 데스크톱 | 모바일 |
|---|---|
| ![관리자 판매 현황](demo/img/admin.png) | ![관리자 판매 현황(모바일)](demo/img/admin-mobile.png) |

## API 문서

http://localhost/api-docs 에서 서비스 7개의 OpenAPI 명세를 Swagger UI로 볼 수 있습니다. Gateway와 같은 주소라서
Try it out으로 실제 API를 바로 호출합니다. 아래는 공연 목록(`GET /api/events`)을 호출한 결과입니다. 로그인이 필요한
API는 Authorize에 토큰을 넣고 호출합니다.

![Swagger UI에서 공연 목록 API 호출](demo/img/swagger-ui.png)

## Istio

### 결제 승인 장애 주입

`VirtualService` fault로 payment → mock-pg 승인 요청에 503을 넣으면 결제는 `CONFIRM_FAILED`로 기록되고 화면은
재시도를 안내합니다.

![장애 주입 중 결제](demo/gif/05-fault.gif)

![재시도 안내](demo/img/fault-retry-alert.png)

실험 기록: [experiments.md E5](experiments.md#e5-결제-승인-장애-주입)

### UI canary

`canary=1` 쿠키가 있으면 web v2로 라우팅됩니다. 푸터의 버전 표시로 구분합니다.

| 쿠키 없음(v1) | `canary=1`(v2) |
|---|---|
| ![web v1](demo/img/canary-v1.png) | ![web v2](demo/img/canary-v2.png) |

### Kiali 서비스 그래프

seatline 네임스페이스를 앱 단위로 본 그래프입니다(최근 5분).

- 초록 엣지: HTTP 호출, 숫자는 초당 요청 수
- 파란 엣지: TCP 연결(Kafka, Postgres, Redis, SMTP), 숫자는 초당 바이트
- 자물쇠 배지: Istio mTLS로 암호화된 연결
- 모든 서비스가 OTel Collector로 보내는 trace 전송(gRPC)은 그래프를 단순하게 하려고 숨겼습니다

![Kiali 서비스 그래프](demo/img/kiali-graph.png)

전체 화면: [kiali-graph-full.png](demo/img/kiali-graph-full.png)

## 관측성

### Grafana

| 비즈니스 | 예매 Saga |
|---|---|
| ![Grafana 비즈니스 대시보드](demo/img/grafana-business.png) | ![Grafana Saga 대시보드](demo/img/grafana-saga.png) |
| **Kafka** | **HTTP(Istio)** |
| ![Grafana Kafka 대시보드](demo/img/grafana-kafka.png) | ![Grafana HTTP 대시보드](demo/img/grafana-http.png) |

### Jaeger

좌석 선점 한 건의 trace입니다(Jaeger 기준 서비스 11개, 사이드카 포함, span 67개). Gateway → reservation →
user(JWT 검증용 JWKS 조회)·queue(입장 토큰 확인)·event-catalog(좌석 조회) → Postgres → Kafka(`reservation.held`,
`event.seats`) → payment·analytics·event-catalog 컨슈머까지 하나로 이어집니다.

![Jaeger trace](demo/img/jaeger-trace.png)

### Kafka

| 토픽 | 컨슈머 그룹 |
|---|---|
| ![kafka-ui 토픽 목록](demo/img/kafka-ui-topics.png) | ![kafka-ui 컨슈머 그룹](demo/img/kafka-ui-consumers.png) |

### 메일(Mailpit)

| 메일함 | 예매 확정 메일 |
|---|---|
| ![Mailpit 메일함](demo/img/mailpit-inbox.png) | ![예매 확정 메일](demo/img/mail-confirmed.png) |

## GitOps·오토스케일링

### ArgoCD

| 앱 목록 | reservation 리소스 트리 |
|---|---|
| ![ArgoCD 앱 목록](demo/img/argocd-apps.png) | ![reservation 리소스 트리](demo/img/argocd-reservation-tree.png) |

### make release

커밋 → 이미지 빌드·push → values 태그 커밋 → Gitea push → ArgoCD 롤아웃 순서로 진행됩니다. 아래 출력의 커밋 해시는
공개 전 개발 이력 기준이라 이 저장소 이력에는 없습니다.

```text
ok   build 완료: mock-pg (tag 8899db6)
pushed mock-pg:8899db6
ok   push 완료
==> Gitea push(main)
==> ArgoCD 새로 고침 → 롤아웃 대기
mock-pg → k3d-seatline-registry:5001/mock-pg:8899db6
ok   release 완료: mock-pg (8899db6, 2026-12-19T21:11:32+09:00)
```

### KEDA

notification을 멈춘 상태에서 확정 이벤트 637건을 쌓은 뒤 재개했습니다. lag에 따라 레플리카가 1 → 2(lite 프로필
상한)로 늘었다가, lag이 0이 된 뒤 1로 줄었습니다(`scripts/verify/keda.sh`).

```text
21:16:29 레플리카  lag 635       # 일시정지 중(레플리카 0이라 값 없음), lag 증가 → Grafana KafkaConsumerLagHigh 알림 메일
21:16:39 레플리카 1 lag 635      # 재개
21:16:49 레플리카 2 lag 516      # KEDA 확장
21:17:00 레플리카 2 lag 516
21:17:10 레플리카 2 lag 81
21:17:20 레플리카 2 lag -2       # exporter 수집 시점 차이로 음수 = 소진
최대 레플리카 2
축소 후 레플리카 1
```

## 부하 테스트

2,000명이 동시에 가입 → 로그인 → 대기열 → 좌석 선택 → 결제 → 승인까지 진행합니다(16GB 노트북, lite 프로필).

```sh
make loadtest VUS=2000
```

```text
http_req_duration{api:queue}                   ✓ 'p(95)<300' p(95)=5.27ms
http_req_duration{api:reservation,expected:yes} ✓ 'p(95)<800' p(95)=31.75ms
http_429 ............ 53.88%   (Gateway rate limit이 대기열 유입을 조절)
http_5xx ............  0.00%
queue_wait_seconds .. p(50)=22.0s p(95)=33.7s
reservations_confirmed 664
초과 판매 0, 좌석 상태 = 캐시, 확정 이벤트 4,542 = 확정 메일 4,542, 노드 메모리 70%
```

실행별 결과와 실패 원인: [loadtest.md](loadtest.md)
