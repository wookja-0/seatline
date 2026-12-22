<!-- prettier-ignore -->
<div align="center">

<img src="web/app/icon.svg" alt="" width="64">

# seatline

[![CI](https://github.com/wookja-0/seatline/actions/workflows/ci.yml/badge.svg)](https://github.com/wookja-0/seatline/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![runs on k3d](https://img.shields.io/badge/runs%20on-k3d-326ce5)
![Kafka](https://img.shields.io/badge/Kafka-Strimzi%20KRaft-231f20)
![Istio](https://img.shields.io/badge/Istio-1.32-466bb0)
[![load test](https://img.shields.io/badge/load%20test-2%2C000%20users%20%C2%B7%200%20oversold-2ea44f)](docs/loadtest.md)

Kafka와 Istio 기반의 공연 티켓 예매 마이크로서비스를 노트북의 k3d 클러스터에서 운영하는 프로젝트입니다.

[개요](#개요) · [주요 기능](#주요-기능) · [시작하기](#시작하기) · [사용법](#사용법) · [데모](docs/demo.md) · [참고 문서](#참고-문서) · [English](README.en.md)

![seatline 홈 화면: 추천 공연과 곧 열리는 예매](docs/demo/img/home-hero.png)

</div>

seatline은 공연 오픈부터 티켓 메일 발송까지의 과정을 서비스 10개로 나눠 구현했습니다. 대기열, 좌석 선점,
가짜 PG를 쓰는 2단계 결제, Saga로 묶은 예매 흐름이 모두 로컬에서 동작하므로 트래픽 폭주, 결제 실패, 파드 장애 같은
상황을 직접 재현하고 Grafana, Jaeger, Kiali로 관찰할 수 있습니다.

> [!NOTE]
> 학습용 프로젝트입니다. 결제는 가짜 PG로만 처리하며 외부에 배포하지 않았습니다.

## 개요

```mermaid
flowchart LR
  B[브라우저] --> GW[Istio gateway]
  GW --> web[web<br/>Next.js]
  GW --> user[user<br/>NestJS]
  GW --> cat[event-catalog<br/>Go]
  GW --> q[queue<br/>Go]
  GW --> res[reservation<br/>Go]
  GW --> pay[payment<br/>NestJS]
  GW --> pg[mock-pg<br/>Go]
  res -- HTTP --> cat
  res -- HTTP --> q
  pay -- HTTP --> pg
  res -- outbox --> K[(Kafka)]
  pay -- outbox --> K
  q --> K
  exp[expiry-worker<br/>Go] --> K
  K --> res
  K --> pay
  K --> cat
  K --> noti[notification<br/>NestJS]
  K --> ana[analytics<br/>FastAPI]
  noti --> mail[Mailpit]
```

예매는 네 단계로 진행됩니다.

1. 오픈 시각에는 **queue**가 초당 정해진 인원만 입장시키고, 입장한 사용자에게 유효 시간이 짧은 입장 토큰을 발급합니다.
2. **reservation**이 좌석을 최대 4개까지 5분간 선점하고 가격을 저장합니다.
3. 사용자가 **가짜 PG** 결제창에서 인증하면 **payment**가 멱등 키와 함께 PG에 승인을 요청합니다. 같은 요청이
   다시 와도 중복 결제는 발생하지 않습니다.
4. 예매가 확정되면 **notification**이 티켓 메일을 발송합니다. 결제가 3번 실패하거나 선점 시간이 지나면 좌석은
   다시 판매 가능 상태가 됩니다.

<details>
<summary>서비스·이벤트 순서로 보기(시퀀스 다이어그램)</summary>

```mermaid
sequenceDiagram
  participant U as 브라우저
  participant Q as queue
  participant R as reservation
  participant K as Kafka
  participant P as payment
  participant G as 가짜 PG
  participant N as notification
  U->>Q: 대기열 진입
  Q-->>U: 입장 토큰
  U->>R: 좌석 선점(입장 토큰)
  R->>K: reservation.held (outbox)
  K->>P: 예매 정보 복제
  U->>P: 결제 시작
  U->>G: 결제창에서 인증
  U->>P: 승인 요청
  P->>G: 승인(Idempotency-Key)
  P->>K: payment.completed (outbox)
  K->>R: 예매 확정, 좌석 판매 완료
  R->>K: reservation.confirmed
  K->>N: 티켓 메일 발송
```

결제가 3번 실패하거나 선점 시간이 지나면 `reservation.cancelled`가 발행되고 좌석이 다시 열립니다(Saga 보상).

</details>

![회원가입부터 대기열, 좌석 선택, 결제, 티켓 발급까지의 흐름](docs/demo/gif/01-booking.gif)

서비스마다 DB를 따로 두고 Kafka(토픽 12개)로 이벤트를 주고받습니다. 즉시 응답이 필요한 호출만 메시 내부
HTTP로 처리합니다.

| 좌석 선택 | 가짜 PG |
|---|---|
| ![좌석 2개를 고른 좌석 배치도](docs/demo/img/seats.png) | ![가짜 PG 결제창](docs/demo/img/mockpg.png) |
| **티켓** | **관리자 판매 현황** |
| ![예매 확정 화면과 티켓](docs/demo/img/result-confirmed.png) | ![관리자 판매 현황](docs/demo/img/admin.png) |

## 주요 기능

- **오픈 대기열**: Redis 기반 대기열, 초당 입장 인원 제한, RS256 입장 토큰. Gateway rate limit이 서비스
  앞단에서 유입량을 조절합니다.
- **outbox·inbox 기반 Saga**: 상태 변경과 이벤트를 한 트랜잭션에 기록하고, 소비하는 쪽은 처리한 이벤트 ID를 저장해
  같은 이벤트가 다시 와도 결과가 달라지지 않습니다.
- **초과 판매 방지**: 한 좌석에 예매 하나만 허용하는 제약을 DB에서 보장합니다. 좌석 이벤트에 버전을 붙여 Redis
  좌석 캐시가 과거 상태로 덮어써지지 않습니다. 동시 사용자 2,000명 기준 초과 판매 0건.
- **결제 복구**: 승인 도중 멈춘 결제는 reconciler가 PG에 실제 결과를 조회해 마무리합니다.
- **Istio**: STRICT mTLS, Gateway JWT 검증, 장애 주입, 재시도, 서킷 브레이커, 가중치·쿠키 기반 canary.
- **관측성**: 예매 한 건을 HTTP와 Kafka 구간까지 하나의 trace로 추적. Grafana 대시보드 4개, 알림 규칙 5개(Mailpit으로
  메일 발송).
- **GitOps·오토스케일링**: `make release`로 빌드·push하면 로컬 Gitea와 ArgoCD가 롤아웃합니다.
  [KEDA](docs/operations.md#keda)는 Kafka lag에 따라 notification을 확장하며, 밀린 티켓 메일 637통을 약 40초 만에
  중복·누락 없이 처리했습니다.

## 시작하기

### 사전 요구사항

- 메모리 16GB 이상(16GB 기기는 lite 프로필 자동 적용)
- Apple Silicon macOS + [OrbStack](https://orbstack.dev), 또는 Windows + WSL2 + Docker Desktop
- k3d, kubectl, Helm, istioctl, k6, Tilt, Go, Node.js, Python 3.12(uv), jq, gitleaks, ShellCheck, golangci-lint

검증한 버전은 k3d 5.9, Istio 1.32.2, Strimzi 1.4.0(Kafka 4.4.0), PostgreSQL 17, Redis 7.4입니다. 선택 사항인 GitOps
구성은 Helm 차트 gitea 12.7.0, argo-cd 10.20.12, keda 2.21.2를 설치합니다.

macOS에서는 Homebrew로 한 번에 설치할 수 있습니다.

```sh
brew install k3d kubectl helm istioctl k6 tilt go node python@3.12 uv jq gitleaks bash shellcheck golangci-lint
```

> [!IMPORTANT]
> Windows에서는 레포를 WSL2 내부에 clone해야 합니다(`/mnt/c` 아래는 지원하지 않음). `.wslconfig`에서 WSL 메모리를
> 10GB로 설정하고 Docker Desktop의 내장 Kubernetes는 비활성화합니다. 모든 명령은 WSL 터미널에서 실행합니다.
> 자세한 내용: [docs/local-setup.md](docs/local-setup.md)

### 로컬에서 실행하기

> [!WARNING]
> macOS에서 OrbStack 메모리 한도가 클러스터에 필요한 값보다 작으면 `make doctor`가 한도를 올리고 OrbStack을
> 재시작합니다. 이때 실행 중인 다른 컨테이너도 모두 멈춥니다.

1. 기기, 도구, 컨테이너 런타임을 점검합니다.
   ```sh
   make host doctor
   ```
2. 클러스터를 만들고 플랫폼(Istio, Kafka, Postgres, Redis, 모니터링)을 설치합니다.
   ```sh
   make cluster-up platform secrets
   ```
3. 서비스를 빌드·배포하고 샘플 공연 데이터를 넣습니다.
   ```sh
   make build push deploy seed
   make status
   ```
4. 브라우저에서 http://localhost/ 에 접속하면 회원가입 후 바로 예매할 수 있습니다.

첫 실행은 약 15–20분 걸립니다. 80번 포트가 이미 사용 중이면 `make host`가 8080번을 고르며, 이때 주소는
http://localhost:8080/ 입니다.

> [!TIP]
> 가짜 PG 결제창에서 결제 결과(승인, 카드 거절, 한도 초과)를 직접 고를 수 있습니다.

make 타깃은 레포 안의 kubeconfig(`.host/kubeconfig`)를 사용하므로 개인 `~/.kube/config`에는 영향을 주지 않습니다.

## 사용법

### 대시보드

아래 명령은 `kubectl`, `istioctl`을 그대로 쓰므로 먼저 클러스터를 지정합니다.

```sh
export KUBECONFIG=$PWD/.host/kubeconfig
```

| 도구 | 여는 방법 |
|---|---|
| Mailpit | `kubectl -n data port-forward svc/mailpit 8025:8025` 실행 후 http://localhost:8025 |
| Grafana | `istioctl dashboard grafana --browser=false` |
| Jaeger | `istioctl dashboard jaeger --browser=false` 실행 후 http://localhost:16686/jaeger |
| Kiali | `make ui-up` 실행 후 `istioctl dashboard kiali --browser=false` |
| API 문서(Swagger UI) | http://localhost/api-docs (명령 없이 바로 열림. 공개 API는 Try it out으로 바로 호출, 로그인이 필요한 API는 Authorize에 토큰 입력) |
| 관리자 화면 | `admin@seatline.local`로 로그인(비밀번호는 `.secrets/accounts/admin`)한 뒤 `/admin` |

| Grafana | Kiali |
|---|---|
| ![Grafana 비즈니스 대시보드](docs/demo/img/grafana-business.png) | ![Kiali 서비스 그래프](docs/demo/img/kiali-graph.png) |

HTTP와 Kafka를 거치는 좌석 선점 한 건의 Jaeger trace: [스크린샷](docs/demo/img/jaeger-trace.png)

### 장애 실험

```sh
make experiment NAME=i5-fault-pg-confirm   # 결제 승인의 30%에 503, 50%에 3초 지연
make experiment-revert NAME=i5
```

| 실험 | 결과 |
|---|---|
| Gateway rate limit 40개·초당 20개로 축소 | 동시 요청 300건 중 254건 429, 대기열 화면은 간격을 늘려 재시도 |
| 결제 승인에 503·지연 주입 | 실제 버그 발견(payment가 Envoy의 평문 503을 처리하지 못함). 수정 후 20건 중 6건이 정상적으로 실패 처리되고 재시도 안내 |
| 타임아웃 2초, 재시도 2회, PG 실패율 50% | 10건 중 4건 재시도, PG 승인은 결제마다 1회 |
| PG 파드 1개 고장 시 서킷 브레이커 | 승인 경로를 별도 subset으로 분리한 뒤 제외 동작, 이후 20건 중 17건 성공 |
| event-catalog canary 10 / 50 / 100% | 11.4%(3,200건 기준), 53%, 100% |
| 쿠키 기반 UI canary | `canary=1`이면 항상 `web v2` |

자세한 기록: [docs/experiments.md](docs/experiments.md)

### 부하 테스트

```sh
make loadtest VUS=2000
```

2,000명이 동시에 로그인 → 대기열 → 좌석 선택 → 결제를 진행하는 시나리오입니다. 16GB 노트북 기준 결과는 대기열 API
p95 5ms, 예약 API p95 32ms, 초과 판매 0건입니다. 지금까지 클러스터에서 확정된 예매 4,542건은 모두 티켓 메일을
정확히 한 통씩 받았습니다. 실행별 결과와 실패 원인·조치는 [docs/loadtest.md](docs/loadtest.md)에 정리했습니다.

### GitOps (선택)

기본 설치는 Helm으로 직접 배포합니다. GitOps를 실습하려면 클러스터 안에 Git 서버(Gitea), ArgoCD, KEDA를 추가로 설치합니다.

```sh
make gitops-up   # 처음 한 번: 클러스터 안에 Gitea, ArgoCD, KEDA 설치
make release     # 커밋할 때마다: 빌드, push, 이미지 태그 갱신, ArgoCD 롤아웃
```

두 명령은 커밋하지 않은 변경이 남아 있으면 실행되지 않습니다. `make loadtest`는 `docs/loadtest.md`에 결과를 한 줄
추가하므로, 부하 테스트를 했다면 이 변경부터 커밋해야 합니다.

### 테스트

| 구분 | 도구 | 명령 |
|---|---|---|
| 단위·통합 | Go `testing`, Jest, pytest, Vitest, testcontainers | `make test test-int` |
| 계약 | JSON Schema(이벤트 12개), OpenAPI(API 7개) | `make contract` |
| 클러스터 | bash, curl, kubectl(검사 54개) | `make verify-all` |
| 브라우저 | Playwright(시나리오 16개, S1–S16) | `make e2e` |
| 부하 | k6 | `make loadtest` |

`make e2e`는 처음 실행할 때 Chromium을 내려받습니다. WSL에서는 `cd web && sudo npx playwright install-deps chromium`도
한 번 실행합니다. 시나리오 5개는 실험 적용이나 환경 변수가 필요해 그냥 `make e2e`를 실행하면 건너뜁니다. 선점 만료(S7,
S8), 대기열 채우기(S13), UI canary(S15), 장애 주입(S16)이 해당하며, 자세한 내용은 [docs/testing.md](docs/testing.md)에
있습니다.

`make verify-all`은 GitOps를 켜기 전에 실행해야 합니다. CF3, X3 검사는 설정을 잠시 바꿔 `make deploy`로 다시
배포하는데, GitOps 모드에서는 ArgoCD가 변경을 되돌리기 때문에 `make deploy`를 쓸 수 없습니다.

### 제약 사항

- 노트북 한 대에서만 검증했습니다. 부하 테스트의 동시 사용자 2,000명은 16GB 노트북에서 돌릴 수 있는 상한이며,
  서비스 자체의 처리 용량을 뜻하지는 않습니다.
- Kafka 브로커를 1대만 띄워서 복제나 브로커 장애 상황은 검증하지 않았습니다.
- 리프레시 토큰을 구현하지 않아 로그인은 1시간 뒤 만료되고, 다시 로그인해야 합니다.
- CI(GitHub Actions)는 lint, 단위·통합·계약 테스트, 비밀값 검사만 실행합니다. 클러스터 검증, E2E, 부하 테스트는
  로컬 클러스터에서 직접 실행해야 합니다.
- GitOps는 클러스터 안의 Gitea를 바라보므로, GitHub에 push해도 배포되지 않습니다.

## 참고 문서

- [데모](docs/demo.md): 전체 스크린샷과 GIF
- [아키텍처](docs/architecture.md): 서비스 구성, 네임스페이스, 레포 구조
- [API](docs/api.md): 경로·요청·응답·오류 코드. 클러스터 실행 중에는 http://localhost/api-docs 에서 Swagger UI로 확인
- [도메인 흐름](docs/domain-flows.md): 좌석·예매·결제 상태, Saga, 경쟁 조건
- [이벤트](docs/events.md), [Kafka](docs/kafka.md): 페이로드, 토픽, 파티션 키
- [Istio](docs/istio.md): 라우팅, mTLS, 권한, 실험
- [관측성](docs/observability.md): trace, 메트릭, 대시보드, 알림
- [운영](docs/operations.md): Makefile 타깃 전체
- [장애 실험 기록](docs/experiments.md), [부하 테스트 기록](docs/loadtest.md)
