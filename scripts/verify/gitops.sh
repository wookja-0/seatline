#!/usr/bin/env bash
# GitOps 검증: G1(gitops-up 상태), G2(코드 변경 → make release → 새 SHA 롤아웃), G3(selfHeal)
#   G2는 빈 커밋을 하나 만들어 새 이미지 태그로 release한다.
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init gitops
apps() { kc -n argocd get applications -o json; }

g1() { # Gitea·ArgoCD·KEDA Ready, 앱 전부 Synced·Healthy
  local ns
  for ns in gitea argocd keda; do
    kc -n "$ns" wait --for=condition=Available deploy --all --timeout=120s >/dev/null || { echo "$ns Deployment Available 아님"; return 1; }
    echo "ok $ns Ready"
  done
  apps | jq -r '.items[] | "\(.metadata.name) \(.status.sync.status) \(.status.health.status)"' | tee "$RUN/apps.txt"
  [ "$(apps | jq '[.items[] | select(.status.sync.status!="Synced" or .status.health.status!="Healthy")] | length')" = 0 ] || { echo "Synced·Healthy 아닌 앱"; return 1; }
  [ "$(apps | jq '.items | length')" -ge 11 ] || { echo "앱 수 부족(root + 서비스 10)"; return 1; }
  kc -n seatline get scaledobject notification analytics >/dev/null || { echo "ScaledObject 없음"; return 1; }
}

g2() { # 코드 변경 → make release(SVC=mock-pg) → 새 SHA로 롤아웃, 다른 수동 명령 없음
  local before after sha
  before="$(kc -n seatline get deploy mock-pg -o jsonpath='{.spec.template.spec.containers[0].image}')"
  git -C "$REPO_ROOT" commit -q --allow-empty -m "chore: empty commit to check release (G2)"
  sha="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
  SVC=mock-pg "$REPO_ROOT/scripts/release.sh"
  after="$(kc -n seatline get deploy mock-pg -o jsonpath='{.spec.template.spec.containers[0].image}')"
  echo "mock-pg 이미지 $before → $after (기대 태그 $sha)"
  [ "${after##*:}" = "$sha" ] || return 1
  # 종료 중인 이전 파드는 빼고, 살아 있는 파드가 모두 새 태그가 될 때까지(최대 2분)
  for _ in $(seq 1 40); do
    kc -n seatline get pods -l app=mock-pg -o json \
      | jq -r '.items[] | select(.metadata.deletionTimestamp == null) | .spec.containers[] | select(.name=="mock-pg") | .image' | sort -u > "$RUN/pod-images.txt"
    [ "$(wc -l < "$RUN/pod-images.txt" | xargs)" = 1 ] && grep -q ":$sha$" "$RUN/pod-images.txt" && break
    sleep 3
  done
  cat "$RUN/pod-images.txt"
  [ "$(wc -l < "$RUN/pod-images.txt" | xargs)" = 1 ] && grep -q ":$sha$" "$RUN/pod-images.txt"
}

g3() { # selfHeal: 손으로 바꾼 Deployment가 되돌아간다
  local want got
  want="$(kc -n seatline get deploy expiry-worker -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="EXPIRY_INTERVAL")].value}')"
  kc -n seatline set env deploy/expiry-worker EXPIRY_INTERVAL=99s >/dev/null
  echo "expiry-worker EXPIRY_INTERVAL $want → 99s (손으로 바꿈)"
  for _ in $(seq 1 60); do
    got="$(kc -n seatline get deploy expiry-worker -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="EXPIRY_INTERVAL")].value}')"
    [ "$got" = "$want" ] && break; sleep 3
  done
  echo "되돌아간 값 $got"
  [ "$got" = "$want" ] || return 1
  kc -n seatline rollout status deploy/expiry-worker --timeout=180s >/dev/null
}

check G1 "make gitops-up: Gitea·ArgoCD·KEDA Ready, 앱 Synced·Healthy, ScaledObject" g1
check G2 "코드 변경(커밋) → make release → ArgoCD가 새 SHA 태그로 롤아웃" g2
check G3 "selfHeal: kubectl set env로 바꾼 Deployment가 Git 상태로 되돌아감" g3
verify_done gitops
