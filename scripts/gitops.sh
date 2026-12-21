#!/usr/bin/env bash
# make gitops-up: 로컬 Gitea + ArgoCD + KEDA 설치, 레포 push, app-of-apps 등록(docs/operations.md GitOps·KEDA)
#   이후 서비스 배포는 make release(ArgoCD 자동 sync, selfHeal). make deploy는 GitOps 앱이 있으면 멈춘다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
# shellcheck source=scripts/lib/gitea.sh
. "$REPO_ROOT/scripts/lib/gitea.sh"
require_cluster
P="$REPO_ROOT/deploy/platform/gitops"
[ -s "$SECRETS_DIR/gitea/admin" ] || die ".secrets/gitea/admin 없음. make secrets 먼저"

log "네임스페이스 gitea·argocd·keda"
kc apply -f "$P/namespaces.yaml" >/dev/null
kc -n gitea create secret generic gitea-admin --from-literal=username="$GITEA_USER" \
  --from-file=password="$SECRETS_DIR/gitea/admin" --dry-run=client -o yaml | kc apply -f - >/dev/null

log "helm: Gitea 12.7.0, KEDA 2.21.2, ArgoCD(argo-cd 10.20.12)"
hm upgrade --install gitea gitea --repo https://dl.gitea.com/charts/ --version 12.7.0 -n gitea -f "$P/gitea-values.yaml" --wait --timeout 10m >/dev/null
hm upgrade --install keda keda --repo https://kedacore.github.io/charts --version 2.21.2 -n keda -f "$P/keda-values.yaml" --wait --timeout 10m >/dev/null
hm upgrade --install argocd argo-cd --repo https://argoproj.github.io/argo-helm --version 10.20.12 -n argocd -f "$P/argocd-values.yaml" --wait --timeout 10m >/dev/null

log "Gitea 저장소 seatline/seatline(공개 읽기, 로컬 전용) + main push"
gitea_open; trap gitea_close EXIT
[ "$(gitea_api GET /repos/$GITEA_USER/seatline | jq -r '.name // empty')" = seatline ] \
  || gitea_api POST /user/repos '{"name":"seatline","private":false,"default_branch":"main","auto_init":false}' | jq -r '.full_name'
gitea_push
gitea_close; trap - EXIT

# values의 이미지 태그가 없거나 지금 빌드된 태그(.host/images)와 다르면 다시 release(빌드·push·태그 커밋·push).
# 클러스터를 새로 만들면 로컬 레지스트리가 비므로 예전에 커밋한 태그로는 이미지를 받을 수 없다.
missing=()
for s in $(selected_services); do
  t="$(sed -n 's/^image: { tag: "\([^"]*\)".*/\1/p' "$REPO_ROOT/deploy/values/values-$s.yaml")"
  [ -n "$t" ] && [ "$t" = "$(last_tag "$s")" ] || missing+=("$s")
done

# 앱을 등록하기 전에 태그를 커밋해야 한다(없으면 chart 기본 tag dev로 바로 sync된다)
if [ "${#missing[@]}" -gt 0 ]; then
  log "values 태그가 없거나 현재 이미지와 다른 서비스: ${missing[*]} → 빌드·push·태그 커밋(RELEASE_BOOTSTRAP)"
  [ -z "$(git -C "$REPO_ROOT" status --porcelain)" ] || die "커밋하지 않은 변경이 있다. 커밋한 뒤 make gitops-up"
  SVC="$(IFS=,; echo "${missing[*]}")" RELEASE_BOOTSTRAP=1 "$REPO_ROOT/scripts/release.sh"
fi

log "app-of-apps 등록(profile $MEM_PROFILE)"
sed -e "s/profile: standard/profile: $MEM_PROFILE/" -e "s|baseUrl: http://localhost|baseUrl: $BASE_URL|" "$REPO_ROOT/deploy/argocd/root.yaml" | kc apply -f - >/dev/null

log "앱 Synced·Healthy 대기"
for _ in $(seq 1 90); do
  bad="$(kc -n argocd get applications -o json | jq -r '.items[] | select(.status.sync.status!="Synced" or .status.health.status!="Healthy") | "\(.metadata.name)=\(.status.sync.status)/\(.status.health.status)"' | xargs)"
  [ -z "$bad" ] && break
  sleep 5
done
kc -n argocd get applications
[ -z "$bad" ] || die "Synced·Healthy가 아닌 앱: $bad"
ok "gitops-up 완료 ($(now_kst)). 배포는 make release"
