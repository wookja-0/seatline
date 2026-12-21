#!/usr/bin/env bash
# make release [SVC=]: 이미지 빌드·push(커밋 SHA 태그) → deploy/values/values-<svc>.yaml image.tag 갱신 → 커밋 → Gitea push
#   → ArgoCD가 새 태그로 롤아웃(docs/operations.md GitOps). 작업 트리가 깨끗해야 한다(태그 = 코드 커밋).
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
# shellcheck source=scripts/lib/gitea.sh
. "$REPO_ROOT/scripts/lib/gitea.sh"
require_cluster
[ -z "$(git -C "$REPO_ROOT" status --porcelain)" ] || die "커밋하지 않은 변경이 있다. 커밋한 뒤 make release"
# RELEASE_BOOTSTRAP=1: make gitops-up이 앱 등록 전에 태그만 만들 때(ArgoCD 대기 없음)
[ "${RELEASE_BOOTSTRAP:-}" = 1 ] || kc -n argocd get application root >/dev/null 2>&1 || die "ArgoCD 앱이 없다. 먼저 make gitops-up"
read -r -a svcs <<<"$(selected_services)"
sha="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"

log "빌드·push: ${svcs[*]} (tag $sha)"
SVC="$(IFS=,; echo "${svcs[*]}")" "$REPO_ROOT/scripts/build.sh"
SVC="$(IFS=,; echo "${svcs[*]}")" "$REPO_ROOT/scripts/push.sh"

set_tag() { # file tag: 최상위 image: 줄을 image: { tag: "<tag>" } 로(없으면 추가). sed -i 차이를 피하려고 awk
  local f="$1" t="$2" tmp; tmp="$(mktemp)"
  awk -v t="$t" 'BEGIN{done=0} /^image:/ {print "image: { tag: \"" t "\" }   # make release가 갱신"; done=1; next} {print} END{if(!done) print "image: { tag: \"" t "\" }   # make release가 갱신"}' "$f" > "$tmp"
  mv "$tmp" "$f"
}
for s in "${svcs[@]}"; do set_tag "$REPO_ROOT/deploy/values/values-$s.yaml" "$(last_tag "$s")"; done
git -C "$REPO_ROOT" add deploy/values
git -C "$REPO_ROOT" commit -qm "chore(release): ${svcs[*]} → $sha" -m "make release: bump image tags; ArgoCD rolls out"
log "Gitea push(main)"
gitea_open; trap gitea_close EXIT
gitea_push
gitea_close
[ "${RELEASE_BOOTSTRAP:-}" = 1 ] && { ok "태그 커밋·push 완료(앱 등록 전): ${svcs[*]} ($sha)"; exit 0; }

log "ArgoCD 새로 고침 → 롤아웃 대기"
for s in "${svcs[@]}"; do kc -n argocd annotate application "$s" argocd.argoproj.io/refresh=normal --overwrite >/dev/null; done
for s in "${svcs[@]}"; do
  want="$(last_tag "$s")"
  for _ in $(seq 1 90); do
    img="$(kc -n seatline get deploy "$s" -o jsonpath='{.spec.template.spec.containers[0].image}')"
    [ "${img##*:}" = "$want" ] && break
    sleep 2
  done
  [ "${img##*:}" = "$want" ] || die "$s: Deployment 이미지가 $want 로 바뀌지 않음(현재 $img). kubectl -n argocd get application $s"
  kc -n seatline rollout status deploy/"$s" --timeout=300s >/dev/null || die "$s 롤아웃 실패"
  echo "$s → $img"
done
ok "release 완료: ${svcs[*]} ($sha, $(now_kst))"
