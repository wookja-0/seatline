# 코딩 컨벤션

모든 시간은 KST로 다루고, 셸 스크립트는 macOS와 WSL2 양쪽에서 같은 결과를 내야 합니다. 커밋, 린트, 오류 형식, 공개 저장소 규칙도 함께 정리했습니다.

## 공통

| 항목 | 규칙 |
|---|---|
| 커밋 | Conventional Commits(`feat(reservation): ...`), 서비스 스코프 명시. 영어로 작성(제목은 명령형, 본문은 바꾼 이유) |
| 서비스 `Makefile` | `test`, `lint`, `build`, `image` 타깃 |
| 오류 응답 | `{"error": {"code": "SEAT_NOT_AVAILABLE", "message": "..."}}` |
| ID | UUIDv7 |

## 테스트와 린트

| 대상 | 테스트 | 린트 |
|---|---|---|
| Go | `go test ./...`, testcontainers로 Postgres와 Kafka 통합 테스트 | `golangci-lint` |
| NestJS | jest | eslint, prettier |
| FastAPI | pytest | `ruff` |
| web | Vitest(컴포넌트), Playwright(E2E) | eslint, prettier |

## 셸 스크립트

모든 스크립트는 macOS와 WSL2 양쪽에서 돌아야 합니다.

- 첫 줄 `#!/usr/bin/env bash`, 다음 줄 `set -euo pipefail`
- bash 5 전제. macOS 기본 bash 3.2는 사용하지 않음(`brew install bash`로 PATH 앞에 배치, `make doctor`가 `bash --version` 확인)
  - 예외: `scripts/host/detect.sh`는 도구 설치 전에 돌아야 하므로 bash 3.2 호환 유지
- 기기마다 달라지는 값(포트, 메모리 프로필, OS)은 스크립트에서 다시 판별하지 않고 `scripts/lib/common.sh`가 읽어 둔 `.host/host.env` 값 사용
- JSON 처리는 `jq`
- 스크립트는 브라우저를 열지 않고 주소만 출력(WSL 호환)
- 경로에 `~`, `/Users/`, `/home/` 하드코딩 금지. 레포 기준 상대 경로 또는 `$REPO_ROOT`(`scripts/lib/common.sh`가 설정) 사용
- `make lint`에 `shellcheck`(`scripts/*.sh`, `scripts/*/*.sh`) 포함. 비밀값 검사는 `make secret-scan`(gitleaks)으로 따로 실행

GNU/BSD 차이가 나는 명령은 쓰지 않습니다.

| 쓰지 않는 명령 | 대안 |
|---|---|
| `sed -i` | `perl -pi -e` 또는 임시 파일 후 `mv` |
| `date -d`, `date -v` | `python3 -c` 또는 `date -u +%s`만 |
| `readlink -f` | `cd "$(dirname "$0")" && pwd` |
| `grep -P`, `xargs -r`, `stat -c` | — |

## 시간

- 기준: 모든 시간을 **KST(Asia/Seoul, UTC+09:00)** 로 처리
- 표기: 오프셋을 포함한 RFC3339(`2026-12-07T14:00:00+09:00`)
- 설정: 컨테이너 환경변수 `TZ=Asia/Seoul`, Postgres `timezone = 'Asia/Seoul'`, 컬럼 타입 `timestamptz`
- 표시: 로그 `ts`, 이벤트 `time`, API 응답, 웹 화면 모두 KST

## git과 공개 저장소

> [!WARNING]
> 공개 저장소이므로 비밀값(키, 토큰, `.env`)은 커밋하지 않습니다. 로컬 비밀값은 `*.local.env`나 K8s Secret 매니페스트 템플릿(`*.example.yaml`)으로만 관리합니다.

- `.gitignore`: `.secrets/`, `.env*`, `artifacts/`(테스트 결과·스크린샷·트레이스), `node_modules/`, `dist/`, `.next/`, `.host/`(기기 판별 결과, kubeconfig)
- 시드 값: `libs/go/kit/seeddata/`(코드). 테스트 계정 비밀번호는 `make secrets`가 만드는 `.secrets/accounts/`(gitignore)
