#!/usr/bin/env bash
# 로컬 Gitea 도우미(make gitops-up, make release). Gitea는 클러스터 안에만 있으므로 port-forward로 연다.
#   gitea_open → GITEA_URL(http://localhost:$GITEA_PORT), 끝나면 gitea_close
#   gitea_push → 로컬 main을 Gitea seatline/seatline main으로 push(자격 증명은 저장하지 않고 헤더로만)
GITEA_PORT="${GITEA_PORT:-3300}"
GITEA_USER=seatline
GITEA_PF_PID=""
gitea_pw() { cat "$SECRETS_DIR/gitea/admin"; }
gitea_open() {
  GITEA_URL="http://localhost:$GITEA_PORT"
  kc -n gitea port-forward svc/gitea-http "$GITEA_PORT:3000" >/dev/null 2>&1 &
  GITEA_PF_PID=$!
  local _
  for _ in $(seq 1 30); do curl -sf "$GITEA_URL/api/healthz" >/dev/null && return 0; sleep 1; done
  die "Gitea port-forward 실패(localhost:$GITEA_PORT). GITEA_PORT= 로 다른 포트를 써 본다"
}
gitea_close() { [ -n "$GITEA_PF_PID" ] && kill "$GITEA_PF_PID" 2>/dev/null || true; GITEA_PF_PID=""; }
gitea_auth() { printf '%s:%s' "$GITEA_USER" "$(gitea_pw)" | base64 | tr -d '\n'; }   # Basic 헤더 값(비밀번호는 .secrets에서)
gitea_api() { # METHOD PATH [JSON]
  curl -s -H "Authorization: Basic $(gitea_auth)" -X "$1" -H 'Content-Type: application/json' ${3:+--data "$3"} "$GITEA_URL/api/v1$2"
}
gitea_push() {
  git -C "$REPO_ROOT" remote get-url gitea >/dev/null 2>&1 \
    || git -C "$REPO_ROOT" remote add gitea "http://localhost:$GITEA_PORT/$GITEA_USER/seatline.git"
  git -C "$REPO_ROOT" -c http.extraHeader="Authorization: Basic $(gitea_auth)" push -q gitea main
}
