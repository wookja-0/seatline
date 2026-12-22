# 로컬 환경

노트북의 k3d 클러스터에서 seatline을 돌리기 위한 호스트 준비, 클러스터·플랫폼 구성, 접속 주소를 정리합니다. macOS(OrbStack)와 Windows(WSL2 + Docker Desktop)를 지원합니다.

## 사전 요구사항

| 항목 | 내용 |
|---|---|
| 컨테이너 런타임 | macOS: **OrbStack만** / Windows: Docker Desktop(WSL2 백엔드) |
| 런타임 메모리 | **10GB 이상**(호스트 16GB면 10GB, 24GB 이상이면 12GB). [메모리 프로필](#메모리-프로필) 참고 |
| 도구 | `k3d`, `kubectl`, `helm`, `istioctl`, `k6`, `tilt` |
| 언어 | Go, Node(LTS), Python 3.12+, `uv` |

## 호스트 판별과 분기

같은 레포를 macOS와 Windows 기기에서 번갈아 사용할 수 있습니다. 기기를 바꿨다면 `make host doctor`로 다시 판별·점검합니다.

```bash
make host          # = scripts/host/detect.sh → .host/host.env, .host/host.json (gitignore)
make doctor        # host.env 기준으로 점검, 고칠 수 있는 건 고치고, 못 고치면 실패
```

- `Makefile`은 맨 위에서 `.host/host.env`를 `include`(없으면 `make host`부터 실행)
- 모든 타깃과 스크립트(`scripts/lib/common.sh`)가 이 값만 보고 분기

### 판별 항목

| 키 | 값 | 판별 방법 |
|---|---|---|
| `HOST_OS` | `macos` / `wsl2` / `linux` / `windows-native` / `unsupported` | `uname -s`, `/proc/version`의 `microsoft` |
| `HOST_MEM_GIB` | 기기 전체 메모리 | macOS `sysctl hw.memsize`, WSL2 `powershell.exe` Win32_ComputerSystem, linux `/proc/meminfo` |
| `RUNTIME` | `orbstack` / `docker-desktop` / `docker-engine` / `colima` / `rancher-desktop` / `not-running` / `none` | `docker info`의 Name·OperatingSystem, `docker context show` |
| `RUNTIME_MEM_GIB` | 런타임 VM이 쓸 수 있는 메모리 | `docker info` MemTotal |
| `MEM_PROFILE` | `lite`(24GB 미만) / `standard` | `HOST_MEM_GIB`. 판별 실패면 `lite`. 환경변수로 덮어쓰기 가능 |
| `RUNTIME_MEM_TARGET_GIB` | 10 / 12 | 프로필별 목표 |
| `BUILTIN_K8S` | `off` / `orbstack` / `docker-desktop` | 해당 context의 API가 응답하는지 |
| `REPO_ON_MNT` | `yes` / `no` | 레포 경로가 `/mnt/`로 시작하는지 |
| `HTTP_PORT` | 80 / 8080 | 80이 이미 쓰이면 8080(우리 k3d 로드밸런서가 쓰는 경우는 제외) |
| `TOOLS_ON_HOST` | `yes`(macOS) / `no` | k6·Chromium이 런타임 메모리 밖에 있는지 |

### 분기표

판별 결과에 따라 `make doctor`가 자동으로 고치거나, 직접 할 일을 U 코드로 알려 줍니다.

| 판별 결과 | 동작 |
|---|---|
| `HOST_OS=macos` | 아래 [macOS](#macos) 절 적용. `RUNTIME`이 `orbstack`이 아니면 `docker context use orbstack` 자동 시도. OrbStack이 없거나 꺼져 있으면 U1 |
| `HOST_OS=wsl2` | 아래 [Windows](#windows) 절 적용. `RUNTIME`이 `docker-desktop`이 아니면 U2, `REPO_ON_MNT=yes`면 U3 |
| `HOST_OS=linux` (WSL 아닌 Linux) | Docker Engine 기준으로 Windows 절의 WSL 안쪽 규칙과 동일(`.wslconfig`·Docker Desktop 항목만 제외). 런타임 메모리 = 기기 메모리 |
| `HOST_OS=windows-native` (Git Bash·MSYS) | 이 셸에서는 진행 불가. U4 |
| `RUNTIME_MEM_GIB` < `RUNTIME_MEM_TARGET_GIB` − 0.5 | macOS: `orb config set memory_mib`(목표×1024) 후 `orb stop && orb start` 자동 실행(클러스터가 아직 없거나 `make cluster-down` 뒤에만). WSL2: U5 |
| `BUILTIN_K8S`≠`off` | 경고만 하고 진행(메모리 낭비, 기능 영향 없음). 끄는 방법은 U6. context는 항상 `k3d-seatline` 명시 |
| `HTTP_PORT=8080` | `make cluster-up`이 `--port 8080:80@loadbalancer`로 생성. 스크립트·k6·E2E base URL은 `http://localhost:8080` |
| `MEM_PROFILE=lite` | [메모리 프로필](#메모리-프로필) 표의 `lite` 값 적용(플랫폼 `deploy/platform/profiles/lite`, 앱 `deploy/values/profile-lite.yaml`) |
| 이전과 `HOST_OS`가 다름 (기기 바뀜) | k3d 클러스터·이미지·`.secrets/`는 기기마다 따로 존재. `make doctor` → `make cluster-up platform secrets` → `make build push deploy seed` 순서로 그 기기 환경을 다시 구성. 테스트 결과(`artifacts/results/`)도 기기별로 다시 생성 |

### 직접 해야 하는 준비 (U1–U7)

자동으로 고칠 수 없어 직접 해야 하는 항목입니다. `make doctor`는 경고·실패 메시지에 해당 코드(U1–U6)를 함께 출력합니다.

| ID | 상황 | 할 일 |
|---|---|---|
| U1 | macOS에 OrbStack 없음/꺼짐 | `brew install --cask orbstack` 후 앱 실행 |
| U2 | WSL에서 Docker Desktop 연결 안 됨 | Docker Desktop 실행, Settings → Resources → WSL integration에서 이 배포판 켜기 |
| U3 | 레포가 `/mnt/c/...` | WSL 홈(`~/`)에 다시 clone |
| U4 | Windows 네이티브 셸에서 실행 | WSL Ubuntu 터미널에서 다시 실행 |
| U5 | WSL 메모리 부족 | `.wslconfig`의 `memory`를 목표값(16GB 기기 10GB, 24GB 이상 12GB)으로 바꾸고 PowerShell `wsl --shutdown`, Docker Desktop 재시작 |
| U6 | 내장 Kubernetes 켜짐 | OrbStack/Docker Desktop 설정에서 Kubernetes 끄기 |
| U7 | sudo 비밀번호 필요 | WSL에서 `sudo npx playwright install-deps chromium` 한 번 실행 |

## OS별 설치

macOS와 Windows를 모두 지원합니다. Windows는 **WSL2 안에서 모든 작업**(레포, 빌드, 실행)을 하는 것이 전제입니다.

| 항목 | macOS (Apple Silicon) | Windows |
|---|---|---|
| 컨테이너 런타임 | **OrbStack만**(Docker Desktop, Colima, Rancher Desktop은 사용하지 않음. 같이 설치돼 있으면 종료) | Docker Desktop (WSL2 백엔드, WSL Integration 켜기) |
| 레포 위치 | 제한 없음 | **WSL2 Ubuntu의 `~/` 아래**. `/mnt/c/...`는 I/O와 Tilt live update가 매우 느려서 금지 |
| 메모리 | `orb config set memory_mib 10240`. OrbStack 기본 상한은 8GB 이하라 반드시 올림 | `.wslconfig`로 지정 |
| 80 포트 | 문제 없음 | IIS나 HTTP.sys와 충돌 가능 |
| 아키텍처 | arm64. Istio, Strimzi, Postgres, Redis, Mailpit 모두 멀티아키 이미지 | amd64 |

### macOS

```bash
brew install --cask orbstack               # 설치 후 앱 한 번 실행
orb config set memory_mib 10240            # 호스트 16GB: 10240, 24GB 이상: 12288
orb config set cpu 6                       # 코어의 75% 정도(8코어면 6)
orb stop && orb start                      # 설정 반영 (orb restart 명령은 없음)
docker context use orbstack                # docker CLI가 OrbStack을 가리키게
docker info --format '{{.Name}} {{.MemTotal}}'   # 이름에 orbstack, 메모리 확인
```

- OrbStack 내장 Kubernetes는 끔(Settings → Kubernetes). 클러스터는 k3d 하나만 사용. 켜 두면 kube context가 `orbstack`으로 바뀌고 메모리를 따로 차지
- 메모리 사용량: OrbStack은 필요한 만큼만 쓰고 반환. `orb top` 또는 Activity Monitor의 OrbStack 항목으로 확인
- `docker context show`가 `orbstack`이 아니면 `Makefile`이 멈추고 위 명령을 안내(`make doctor`)

### Windows

1. WSL2와 Ubuntu 설치(PowerShell 관리자). Windows 11 또는 Windows 10 22H2, `wsl --version` 2.x 필요
   ```powershell
   wsl --install -d Ubuntu-24.04
   wsl --update
   wsl --version
   ```
2. `%UserProfile%\.wslconfig` 작성. Docker Desktop(WSL2 백엔드)은 이 값을 메모리 상한으로 사용(Docker Desktop 설정 화면의 메모리 슬라이더는 쓰지 않음)
   ```ini
   [wsl2]
   memory=10GB        # 호스트 16GB: 10GB, 24GB 이상: 12GB
   processors=6       # 코어의 75% 정도
   swap=8GB

   [experimental]
   autoMemoryReclaim=dropcache   # gradual은 Docker Desktop Resource Saver와 같이 쓰면 WSL이 멈추는 문제가 있어 쓰지 않는다
   ```
   저장 후 `wsl --shutdown`, Docker Desktop 재시작
3. Docker Desktop 설정
   - General: **Use the WSL 2 based engine** 켬
   - Resources → WSL integration: `Ubuntu-24.04` 켬
   - Resources → Advanced → **Resource Saver 끔**
   - Kubernetes: **Enable Kubernetes 끔**(클러스터는 k3d 하나만)
4. 이후 모든 작업은 Ubuntu 터미널 안에서 진행. 레포는 WSL 안에서 `git clone`(Windows용 Git으로 받으면 줄바꿈과 실행 권한이 깨짐)
   ```bash
   docker info --format '{{.Name}} {{.MemTotal}}'   # docker-desktop, 약 10GB
   free -g                                          # WSL 쪽 total 약 10GB
   ```
5. Windows는 k6, Playwright Chromium까지 **WSL 안에서** 실행. macOS와 달리 이들도 위 10GB 안에서 쓰므로 16GB 기기에서는 [메모리 프로필](#메모리-프로필)의 주의사항 필수
6. 브라우저 확인: WSL 안 `localhost`의 포트(80, port-forward한 8025 등)는 Windows 브라우저에서도 `http://localhost:...`로 열림. `istioctl dashboard`는 WSL에서 브라우저를 열지 못하므로 `--browser=false`로 주소만 받아 Windows 브라우저에서 열기

80 포트 사용 여부 확인(PowerShell):

```powershell
netstat -ano | findstr :80
```

- 사용 중이면 `make host`가 `HTTP_PORT=8080`으로 정함(직접 고칠 필요 없음)
- `Makefile`이 `HTTP_PORT`로 k3d 포트 매핑(`--port ${HTTP_PORT}:80@loadbalancer`) 결정. `cluster.yaml`에는 포트를 적지 않음
- 스크립트, k6, Playwright의 base URL도 같은 값(`BASE_URL=http://localhost:${HTTP_PORT}`) 사용

> [!NOTE]
> `HTTP_PORT=8080`인 기기에서는 모든 문서의 `http://localhost/`를 `http://localhost:8080/`으로 바꿔 접속합니다.

### 도구 설치

두 OS 모두 Homebrew로 설치합니다. Windows는 WSL Ubuntu 안에서 먼저 아래 패키지를 설치한 뒤 Homebrew(Linux)를 https://brew.sh 안내대로 설치하고, 마지막에 나오는 `eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"`를 `~/.bashrc`에 추가합니다.

```bash
sudo apt-get update && sudo apt-get install -y build-essential curl git make jq   # Windows(WSL)만
```

```bash
brew install k3d kubectl helm istioctl k6 tilt go node python@3.12 uv jq gitleaks bash shellcheck golangci-lint
k3d version && kubectl version --client && helm version && istioctl version --remote=false \
  && k6 version && tilt version && go version && node -v && python3.12 -V && uv --version && bash --version | head -1
```

`make doctor`가 위 버전을 모두 출력하고, 없는 도구가 있으면 설치 명령을 안내합니다.

### 공통 설치 단계

1. 줄바꿈 통일: 레포 루트 `.gitattributes`
   ```gitattributes
   * text=auto eol=lf
   *.ps1 text eol=crlf
   ```
2. inotify 한도 상향: 파드가 많아지면 `too many open files` 오류 발생. k3d 노드는 런타임 VM 안의 컨테이너라 VM 커널 값을 올림. 두 OS 모두 같은 명령(`make doctor`가 확인, `make cluster-up`이 실행)
   ```bash
   docker run --rm --privileged alpine sh -c \
     'sysctl -w fs.inotify.max_user_instances=512 fs.inotify.max_user_watches=524288'
   ```
   OrbStack·Docker Desktop을 재시작하면 값이 돌아가므로 `make cluster-up`마다 다시 실행
3. 이미지 아키텍처: 이미지는 기기마다 로컬에서 빌드해 로컬 k3d 레지스트리에 올리므로 기기 간 아키텍처 차이는 무관. 원격 레지스트리(GHCR 등)를 공유할 때만 멀티아키로 빌드
   ```bash
   docker buildx build --platform linux/amd64,linux/arm64 ...
   ```
4. Dockerfile 베이스 이미지: 멀티아키를 지원하는 공식 이미지만 사용(`golang`, `node`, `python`, `distroless`). 아키텍처를 고정하는 `--platform` 지정 금지

## 메모리 프로필

`make host`가 **호스트(기기) 전체 메모리**를 기준으로 `MEM_PROFILE`을 정합니다. `MEM_PROFILE=lite|standard`로 직접 덮어쓸 수도 있습니다.

- macOS: `sysctl -n hw.memsize`
- Windows(WSL2): `powershell.exe -NoProfile -Command "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory"`
  - WSL 안의 `free`는 `.wslconfig` 상한(10GB)을 보여 주므로 판별에 쓰지 않음
  - `powershell.exe`를 부르지 못하면 `lite`로 정하고 경고

| 항목 | `lite` (호스트 24GB 미만, 16GB 기기) | `standard` (24GB 이상) |
|---|---|---|
| 런타임 메모리 상한 | 10GB | 12GB |
| k3d 노드 | server 1, agent 0(`--agents 0`) | server 1, agent 2 |
| kafka-ui, Kiali | 설치하되 replicas 0. 필요할 때 `make ui-up`, 끝나면 `make ui-down` | 항상 켬 |
| Kafka | 요청 768Mi, 상한 1Gi, `-Xms384m -Xmx512m` | 요청 1Gi, 상한 1.5Gi, `-Xmx768m` |
| Prometheus | 보존 1일, 요청 384Mi | 보존 2일, 요청 512Mi |
| Jaeger | 최대 20,000 trace | 최대 50,000 trace |
| ArgoCD | dex·notifications·applicationset 끔, 상한 합계 768Mi | 기본 구성 |
| HPA·KEDA 최대 | 2 | 3 |
| 이미지 빌드 | 한 번에 하나(`BUILD_JOBS=1`) | 2 |
| k6 최대 VU(최대 부하 실행) | 2,000(이 기기의 상한) | 5,000 목표 |

- 값 위치: 플랫폼·애드온은 kustomize 프로필 `deploy/platform/profiles/lite`(= `standard` + 패치), 앱 공통 값은 `deploy/values/profile-lite.yaml`. `make platform`, `make deploy`, `make gitops-up`이 `MEM_PROFILE`에 맞는 쪽을 자동 선택
- 프로필은 자원만 변경. 기능·테스트 항목은 같고, 다른 점은 최대 부하의 VU 상한뿐(16GB 기기에서는 2,000 VU, [operations.md](operations.md) "부하 테스트")

16GB 기기에서 함께 지킬 것:

- 부하 테스트 중에는 이미지 빌드·Tilt 중지
- `make status`의 노드 메모리가 85%를 넘으면 `make ui-down` 후 다시 확인
- macOS: Playwright Chromium과 k6는 OrbStack 밖(호스트)에서 실행. 무거운 IDE·브라우저 탭 줄이기
- Windows: k6, Chromium이 WSL 10GB 안에 함께 있음
  - 부하 중 브라우저 예매처럼 이들이 함께 도는 테스트는 `make ui-down` 상태에서 실행
  - `free -m`의 available이 1GB 아래로 내려가면 VU를 줄여 다시 실행
  - Windows 쪽 앱(브라우저, IDE)은 남은 약 6GB 사용

## 클러스터 (`deploy/k3d/cluster.yaml`)

```yaml
apiVersion: k3d.io/v1alpha5
kind: Simple
metadata:
  name: seatline
servers: 1
agents: 2     # lite는 make cluster-up이 --agents 0 으로 덮어씀
# ports는 적지 않는다: make cluster-up이 --port "${HTTP_PORT}:80@loadbalancer" 로 넣는다
# 로드밸런서 nginx worker_connections는 8192(options.k3d.loadbalancer.configOverrides). 기본 1024는 오픈 러시에서 바닥난다
registries:
  create:
    name: k3d-seatline-registry
    host: "0.0.0.0"
    hostPort: "5001"
options:
  k3s:
    extraArgs:
      - arg: --disable=traefik
        nodeFilters: [server:*]
```

```bash
k3d cluster create --config deploy/k3d/cluster.yaml \
  --port "${HTTP_PORT}:80@loadbalancer" $( [ "$MEM_PROFILE" = lite ] && echo --agents 0 )   # make cluster-up이 실행
# 이미지 push: localhost:5001/<svc>:<tag>
# 파드 image:  k3d-seatline-registry:5001/<svc>:<tag>
```

> [!IMPORTANT]
> kubeconfig는 사용자 `~/.kube/config`가 아니라 레포 안 `.host/kubeconfig`(gitignore)만 씁니다. `make cluster-up`이 만들고, kube context는 항상 `k3d-seatline`입니다.

- 스크립트: `scripts/lib/common.sh`의 `kc`(= `kubectl --kubeconfig .host/kubeconfig --context k3d-seatline`)로만 클러스터 호출
- 셸에서 직접 볼 때: `export KUBECONFIG=$PWD/.host/kubeconfig`

## 플랫폼

아래 명령은 모두 `make platform` 한 번으로 실행됩니다. 비밀값은 `make secrets`([security.md](security.md))로 만듭니다.

```bash
kubectl apply -f deploy/platform/namespaces.yaml   # seatline(istio-injection=enabled), kafka, data, observability

# Istio (sidecar 모드): profile default + holdApplicationUntilProxyStarts, OTel 트레이스
istioctl install -f deploy/platform/istio/istio.yaml -y
kubectl apply -f deploy/platform/istio/telemetry.yaml

# Strimzi 1.4.0 (Helm, OCI) + Kafka 4.4.0 (KRaft, kafka.strimzi.io/v1)
helm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator --version 1.4.0 \
  -n kafka -f deploy/platform/strimzi/values.yaml

# 애드온(kiali, prometheus, grafana, jaeger)·OTel·kafka-ui·Kafka CR·토픽·data(Postgres·Redis·Mailpit) 한 번에
kubectl apply --server-side -k deploy/platform/profiles/<MEM_PROFILE>
kubectl -n kafka wait kafka/seatline-kafka --for=condition=Ready --timeout=600s
# bootstrap: seatline-kafka-kafka-bootstrap.kafka.svc:9092

# Postgres 서비스별 DB·계정
kubectl apply -f deploy/data/postgres-bootstrap-job.yaml
```

## 접속 주소

| 대상 | 주소 |
|---|---|
| Web | `http://localhost/` |
| API | `http://localhost/api/...` |
| API 문서(Swagger UI) | `http://localhost/api-docs` |
| 가짜 PG 결제창 | `http://localhost/pg/checkout/{sessionId}` (결제 흐름에서 자동으로 열림) |
| Kiali | `istioctl dashboard kiali --browser=false` (`lite`는 먼저 `make ui-up`) |
| Grafana | `istioctl dashboard grafana --browser=false` |
| Jaeger | `istioctl dashboard jaeger --browser=false` 실행 후 http://localhost:16686/jaeger |
| kafka-ui | `kubectl -n kafka port-forward svc/kafka-ui 8081:8080` (`lite`는 먼저 `make ui-up`) |
| Mailpit | `kubectl -n data port-forward svc/mailpit 8025:8025` |

## E2E 도구

```bash
# Node 20 이상 필요
cd web && npx playwright install chromium   # make e2e도 처음 실행할 때 설치
# WSL(Ubuntu)만: Chromium 실행에 필요한 시스템 라이브러리
sudo npx playwright install-deps chromium
```

- 결과물: `artifacts/e2e/`(`.gitignore` 대상)
- 사용법과 시나리오: [testing.md](testing.md)
