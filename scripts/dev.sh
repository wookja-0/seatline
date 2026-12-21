#!/usr/bin/env bash
# make dev: Tilt 개발 루프(레포 kubeconfig로). 마이그레이션은 make deploy가 적용한 상태를 전제로 한다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
require_cluster
cd "$REPO_ROOT"
exec tilt "${@:-up}"
