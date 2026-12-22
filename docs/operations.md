# 운영

모든 작업은 `make` 타깃 하나로 실행하며, 타깃은 두 번 실행해도 안전합니다. 아래에 타깃 목록과 개발 루프(Tilt), GitOps(로컬 Gitea + ArgoCD), KEDA, 부하 테스트, Istio 장애 실험, 문제 해결을 모았습니다.

## Makefile 타깃

문서에 나오는 `make` 명령은 모두 이 표에 있습니다.

| 타깃 | 하는 일 |
|---|---|
| `host` | `scripts/host/detect.sh` → `.host/host.env`·`host.json` 생성. 작업 시작 전 실행. 다른 타깃도 이 파일이 없으면 먼저 실행 |
| `doctor` | `host.env` 기준 런타임 점검(아래 표), 분기표의 자동 조치 실행. 문제가 있으면 고칠 명령을 출력하고 실패 |
| `cluster-up` / `cluster-down` | `doctor` → inotify 설정 → k3d 클러스터 생성·삭제(`HTTP_PORT`, `MEM_PROFILE`의 agent 수 반영) |
| `platform` | Istio, 애드온, Strimzi·Kafka·토픽, data(Postgres·Redis·Mailpit), OTel Collector, kafka-ui 설치(`deploy/platform/profiles/<MEM_PROFILE>` kustomize), Postgres 계정 bootstrap Job. `secrets` 먼저 실행 필요. 끝나면 `kubectl wait` |
| `ui-up` / `ui-down` | Kiali·kafka-ui를 replicas 1 / 0으로 조정(`lite`의 메모리 절약용, `standard`에서는 변화 없음) |
| `secrets` | 키·비밀번호 생성 → `.secrets/` + K8s Secret ([security.md](security.md)) |
| `status` | 파드·토픽·컨슈머 lag·최근 실패 테스트 요약 출력 |
| `build SVC=` / `build` | 이미지 빌드(태그 `dev` + git 짧은 SHA). 동시 빌드 수 `BUILD_JOBS`(`lite` 1, `standard` 2) |
| `push SVC=` / `push` | `localhost:5001`로 push |
| `deploy SVC=` / `deploy` | 공통 Helm chart로 배포(마이그레이션 Job 포함). Istio 라우팅·정책과 Swagger UI(`/api-docs`)도 함께 적용. `OVERRIDES=test`면 `deploy/values/test-overrides.yaml` 추가 적용 |
| `seed` / `seed-demo` / `seed-reset` | seed 적용, 데모 판매 상태 재현, 초기화 ([data-model.md](data-model.md)) |
| `dev` | `tilt up` |
| `lint SVC=` / `lint` | 서비스별 린트(golangci-lint, eslint, ruff). `SVC` 없이 실행하면 shellcheck(`scripts/`)와 helm lint(`deploy/charts/service`)도 실행 |
| `test SVC=` / `test` | 단위 테스트 |
| `test-int SVC=` / `test-int` | 통합 테스트(testcontainers) |
| `contract` | 이벤트 계약 테스트 ([events.md](events.md)) |
| `verify FEATURE=` | `scripts/verify/<feature>.sh` 하나 실행 |
| `verify-all` | `scripts/verify/`의 platform → services → auth → catalog → reservation-sync → sync-api → saga → istio → security → observability → queue → admin → oversell을 순서대로 실행(실패해도 끝까지). 나머지(alerts, canary, experiments, gitops, keda, manifests)는 `make verify FEATURE=…`로 따로 실행. CF3·X3은 `make deploy`를 쓰므로 GitOps를 켜기 전에 실행해야 함 |
| `e2e` | Playwright 회귀(`web/e2e`). 처음 실행할 때 Chromium 설치 |
| `loadtest` | k6 `load-test/open-rush.js` 실행 + 결과 정리 |
| `experiment NAME=` / `experiment-revert NAME=` | Istio 실험 매니페스트 적용·원복 |
| `gitops-up` | 로컬 Gitea + ArgoCD + KEDA 설치, 앱 등록 |
| `release` | 이미지 빌드·push(SHA 태그) → values 태그 갱신 → 커밋 → Gitea push |
| `dlq-replay` | `notification.dlq` 재처리(`DRY_RUN=1` 지원) |
| `secret-scan` | gitleaks |

`doctor` 점검 항목:

| 대상 | 항목 |
|---|---|
| macOS | docker context `orbstack`, 메모리 상한 ≥ 10GB, OrbStack 내장 k8s 꺼짐 |
| Windows | WSL2 안에서 실행 중(`/proc/version`에 `microsoft`), 레포가 `/mnt/` 아래가 아님, `docker info` 이름 `docker-desktop`, WSL 메모리 ≥ 9.5GB, Docker Desktop 내장 k8s 꺼짐(`kubectl config get-contexts`에 `docker-desktop` 없음) |
| 공통 | 도구 버전, kube context, inotify 값, 80 포트, `MEM_PROFILE` 출력 |

공통 규칙:

- 변수: `.host/host.env`의 값(`HOST_OS`, `MEM_PROFILE`, `HTTP_PORT` 등, [local-setup.md](local-setup.md) "호스트 판별과 분기")을 `include`. 명령줄에서 덮어쓰기 가능(`make deploy MEM_PROFILE=standard`). 그 밖에 `BUILD_JOBS`, `OVERRIDES`
- 모든 타깃은 멱등(두 번 실행해도 안전)
- 실패 시 0이 아닌 코드로 종료, 스크립트 마지막 줄에 `FAIL <원인>` 출력(make로 부르면 그 뒤에 make의 `Error 1` 줄이 붙음)

## 개발 루프 (Tilt)

- `Tiltfile`: 서비스마다 `docker_build` + 공통 Helm chart 배포
  - live update 없음. 소스가 바뀌면 이미지를 다시 빌드해 배포(Go는 레포 루트 컨텍스트로 `libs/go/kit` 포함)
  - web은 `next dev` 대신 프로덕션 빌드 이미지 사용(라우팅·헤더를 실제와 같게)
  - 마이그레이션 Job 없이 배포(`migration.enabled=false`). DB 스키마가 있어야 하므로 처음에 `make deploy`를 한 번 실행한 뒤 `make dev`
- 리소스 이름은 서비스 이름과 동일
- `tilt ci`: 한 번 올리고 끝나는 모드, CI처럼 사용
- Tilt로 작업한 뒤 `make deploy`를 실행하면 helm 배포 상태로 돌아갑니다. Tilt가 바꾼 이미지·라벨은 `--force-conflicts`로 덮어씁니다

## GitOps

외부 계정 없이 실습할 수 있도록 Git 서버(Gitea)도 클러스터 안에서 실행합니다.

```
make release ──▶ 이미지 push (k3d-seatline-registry:5001/<svc>:<sha>)
            └─▶ deploy/values/values-<svc>.yaml 태그 갱신 → git commit → git push gitea main
                                                                 │
                                          ArgoCD (app-of-apps, 자동 sync) ◀─┘
```

| 구성 | 내용 |
|---|---|
| Gitea | ns `gitea`, 레포 `seatline/seatline`, 로컬 remote 이름 `gitea`. 관리자 `seatline`, 비밀번호 `.secrets/gitea/admin`(계정·토큰은 `make secrets`가 생성) |
| ArgoCD | ns `argocd`, `deploy/argocd/root.yaml`(app-of-apps) → `deploy/argocd/apps`(서비스별 Application, 공통 chart + values). `syncPolicy.automated{prune, selfHeal}` |
| 설치 값 | `deploy/platform/gitops/`: gitea 차트 12.7.0·sqlite, argo-cd 10.20.12(dex·notifications·applicationSet 끔), keda 2.21.2. 차트는 `helm --repo`로 받음(사용자 helm 저장소 설정을 바꾸지 않음) |
| 대상 밖 | 플랫폼(Istio·Strimzi·data)은 `make platform`이 관리 |

- Gitea 접속: 클러스터 안에만 존재. 스크립트가 `kubectl port-forward`로 `localhost:3300`(`GITEA_PORT=`)을 잠깐 열어 push
- 저장소는 공개 읽기(로컬 전용)라 ArgoCD에 자격 증명 불필요. push 자격 증명은 git 설정에 저장하지 않고 요청 헤더로만 전달
- `deploy/argocd/apps`: 서비스 목록으로 Application을 만드는 작은 Helm chart
  - `profile`이 lite면 `profile-lite.yaml` 추가
  - notification·analytics는 `keda.enabled=true`
  - 이미지 태그는 `values-<svc>.yaml`의 `image.tag`(`make release`가 갱신)
- `make gitops-up`: values에 태그가 없으면 먼저 빌드·push·태그 커밋(`RELEASE_BOOTSTRAP`), 그다음 root 앱 등록. 등록 후 ArgoCD가 기존 helm 배포를 넘겨받음
- 배포 확인: 코드 변경 → `make release` → ArgoCD가 새 태그로 롤아웃 → 파드 이미지 태그 확인

> [!WARNING]
> GitOps 모드에서는 `make deploy`가 멈춥니다(selfHeal이 helm 변경을 되돌림). `OVERRIDES=test`나 `make experiment`의 `kubectl set env`처럼 손으로 바꾸는 작업은 GitOps 전에 하거나, 해당 앱의 자동 sync를 잠시 끄고 합니다.

## KEDA

오픈 직후 예매 확정이 몰리면 `reservation.confirmed`가 쌓여 티켓 메일(notification)과 판매 집계(analytics)가 밀립니다.
KEDA로 밀린 양(Kafka consumer lag)에 맞춰 컨슈머를 늘리고, 다 처리하면 다시 1개로 줄입니다.

### 왜 KEDA인가

- 처리할 양을 직접 기준으로 삼기 위해: 메일 발송은 SMTP 응답을 기다리는 시간이 대부분이라 CPU 사용률만으로는 밀림이
  잘 드러나지 않음. 컨슈머 그룹의 lag이 "아직 처리하지 못한 이벤트 수" 그 자체
- KEDA는 Kafka lag 트리거를 기본 제공하고, 내부적으로 HPA를 만들어 관리 → 앱 코드 변경 없음
- 평소에는 1개만 띄워 16GB 노트북 메모리를 아낌

### 설정

| 대상 | 컨슈머 그룹 | 토픽 | `lagThreshold` | 최소 / 최대 |
|---|---|---|---|---|
| notification | `notification-mailer` | `reservation.confirmed` | 50 | 1 / 3 |
| analytics | `analytics-sales` | `reservation.confirmed` | 200 | 1 / 2 |

- `deploy/values/values-<svc>.yaml`의 `keda` 값 → 공통 chart가 Kafka trigger `ScaledObject` 생성
- 최대값은 토픽 파티션 수(6) 이하: 파티션보다 많은 컨슈머는 할당받을 파티션이 없어 놀게 됨. lite 프로필은 최대 2
- KEDA는 GitOps 앱으로만 설치(`make gitops-up`). helm 배포만 한 클러스터에는 CRD가 없어 `keda.enabled=false`
- 축소: `minReplicaCount: 1`이면 `cooldownPeriod`는 쓰이지 않음(0으로 줄일 때만 적용). KEDA가 만든 HPA의 기본 축소
  안정화 시간(5분)을 따라 lag이 0이 된 뒤 약 5분 후 1개로 복귀

### 확인 방법

`make verify FEATURE=keda`(`scripts/verify/keda.sh`, 10–15분)

1. notification을 0개로 멈춤(`autoscaling.keda.sh/paused-replicas=0`)
2. `scripts/ops/burst-confirmed.sh`로 실제 예매를 빠르게 반복해 확정 이벤트 600건 이상 생성
3. lag이 쌓여 Grafana `KafkaConsumerLagHigh` 알림이 Mailpit으로 오는지 확인
4. 일시정지 해제 → 레플리카 증가 → lag 0 → 1개로 축소
5. 확정 수 = 발송 기록(`sent_mails`) = Mailpit 메일 수인지 확인(중복·누락 0)

### 결과 (2026-12-19, lite 프로필)

| 항목 | 결과 |
|---|---|
| 쌓인 이벤트 | 확정 637건, lag 635 |
| 알림 | lag이 쌓인 지 약 2분 뒤 `KafkaConsumerLagHigh` 발화, 알림 메일 1통 |
| 확장 | 재개 10초 뒤 레플리카 1 → 2(lite 상한) |
| 소진 | 재개 후 약 40초 만에 lag 0 |
| 축소 | 약 5분 뒤 1개로 복귀 |
| 메일 | 확정 637건 = `sent_mails` 637 = Mailpit 637통, 중복·누락 0 |

- [x] lag 기준 확장·축소 동작
- [x] 확장 중에도 메일 중복·누락 없음(같은 이벤트는 최대 1통)
- [x] 밀림이 알림 메일로 감지됨

시간별 로그는 [demo.md](demo.md#keda)에 있습니다.

## 부하 테스트 (`make loadtest`)

| 항목 | 내용 |
|---|---|
| 스크립트 | `load-test/open-rush.js` |
| 규모 | 기본 1,000 VU(`VUS=`로 5,000까지) |
| 대상 | 대표 공연의 `SHOW_INDEX`(기본 0) 회차. 좌석이 다 팔렸으면 `EVENT_ID=`로 다른 OPEN 공연 선택 |
| 흐름 | 가입(사전 생성 계정 풀) → 로그인 → 대기열 진입 → 2초 폴링 → 입장 → 좌석 조회 → 빈 좌석 1–2개 예약 → 결제 시작 → mock-pg 승인(서버 간 경로 대신 브라우저 경로 `/pg/checkout/.../authorize`를 HTTP로 직접 호출) → confirm |

통과 조건:

- 좌석 초과 판매 0건(`scripts/verify/oversell.sql`: 같은 seat_id의 CONFIRMED 2건 이상 조회 결과 0)
- 대기열 API p95 < 300ms, 예약 API p95 < 800ms(429 제외)
- 5xx 비율 < 1%
- 실패한 VU의 사유는 `SEAT_NOT_AVAILABLE`, `RATE_LIMITED`만 허용

결과 기록:

- `artifacts/load/<run>/summary.json`
- [loadtest.md](loadtest.md) 표에 실행마다 한 행 자동 추가(실행 시각, 커밋, 동시 사용자, p95, 429·5xx 비율, 초과 판매 수, 노드 메모리, 판정)
- 실패한 실행은 표 아래 "실패 원인과 조치"에 한 행씩 기록
- `docs/loadtest.md`는 git이 추적하는 파일이라 `make loadtest` 뒤에는 작업 트리가 바뀝니다. 작업 트리가 깨끗해야 하는 `make release`·`make gitops-up` 전에 커밋합니다

> [!NOTE]
> `MEM_PROFILE=lite`(16GB 기기)에서는 2,000 VU가 상한이며, 5,000 VU는 이 프로필에서 실행하지 않았습니다. 부하 중에는 빌드·Tilt를 멈추고 `make status`로 노드 메모리를 함께 기록합니다.

## Istio 장애 실험

| 항목 | 내용 |
|---|---|
| 매니페스트 | `deploy/istio/experiments/<번호>-<이름>.yaml`(예: `i5-fault-pg-confirm`, 단계가 있는 canary는 `i8-canary-catalog-10/50/100`) |
| 적용 | `make experiment NAME=i8-canary-catalog-50` |
| 원복 | `make experiment-revert NAME=i8`(접두어). 실험 객체 삭제 후 `deploy/istio/` 전체 재적용 |
| 추가 워크로드 | mock-pg-faulty, event-catalog-v2, web-v2와 mock-pg 실패율은 `scripts/experiment.sh`가 함께 띄우고 원복 때 삭제 |

기록은 [experiments.md](experiments.md)에 실험마다 아래 형식으로 남깁니다.

```
## E5. 결제 승인 장애 주입

- **변경**: 대상, 비율, 매니페스트 이름
- **예상**: 일어날 것으로 본 결과
- **결과**: 수치(표나 목록). 예상과 다르면 "1차 결과: …"에 원인·조치, 이어서 "2차 결과"
- **확인**
  - [x] 예상과 일치
  - [x] 원복 후 같은 요청 정상
- **정리**: 배운 점 한두 줄
```

## CI (GitHub Actions)

`.github/workflows/ci.yml`은 main 브랜치 push와 pull request마다 실행됩니다. 클러스터 없이 돌릴 수 있는 검사만 포함합니다.

| job | 내용 |
|---|---|
| `check` | `make lint`, `make test`, `make secret-scan` |
| `integration` | `make test-int`(testcontainers: Postgres, Redis, Kafka), `make contract` |

클러스터 검증(`make verify-all`), E2E, 부하 테스트, Istio 실험은 로컬 클러스터에서 실행합니다.

## DLQ 재처리

[notification.md](notification.md) "DLQ 재처리" 참고.

## 문제 해결

| 증상 | 확인 | 조치 |
|---|---|---|
| 파드가 `Init`에서 멈춤 | `kubectl describe pod`, istio-init 로그 | inotify 한도([local-setup.md](local-setup.md)), 메모리 |
| 앱이 Kafka·DB 연결 실패 후 재시작 반복 | `holdApplicationUntilProxyStarts` 설정 | `make platform` 다시 실행 |
| 80 포트 충돌 | `lsof -i :80` / `netstat` | `HTTP_PORT=8080` |
| 이미지 pull 실패 | 파드 이미지 이름이 `k3d-seatline-registry:5001/...`인지 | `make push` |
| 컨슈머 lag만 늘어남 | `make status`, 컨슈머 로그 | 핸들러 예외 확인, DLQ 확인 |
| 메일이 안 옴 | notification 로그, `notification_failed_total` | Mailpit 파드, `SMTP_HOST` |
