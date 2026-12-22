#!/usr/bin/env bash
# make deploy [SVC=] [OVERRIDES=test]: 공통 chart로 배포(마이그레이션 Job 포함) + Istio 라우팅·정책
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
require_cluster
read -r -a svcs <<<"$(selected_services)"
V="$REPO_ROOT/deploy/values"
# GitOps 모드(make gitops-up 이후)에서는 ArgoCD selfHeal이 helm 변경을 되돌리므로 make release를 쓴다
if kc -n argocd get application root >/dev/null 2>&1 && [ "${FORCE:-}" != 1 ]; then
  die "GitOps 모드: 배포는 make release. (ArgoCD 앱을 지우거나 FORCE=1이면 helm으로 배포, selfHeal이 되돌릴 수 있음)"
fi

log "Istio 라우팅·정책: kubectl apply -f deploy/istio/ (Gateway, VirtualService, PeerAuthentication, JWT, AuthorizationPolicy)"
kc apply -f "$REPO_ROOT/deploy/istio/" >/dev/null

log "API 문서(Swagger UI): api/openapi/*.yaml → ConfigMap docs/swagger-specs, deploy/swagger-ui/"
kc apply -f "$REPO_ROOT/deploy/swagger-ui/" >/dev/null
kc -n docs create configmap swagger-specs --from-file="$REPO_ROOT/api/openapi" --dry-run=client -o yaml | kc apply -f - >/dev/null

for s in "${svcs[@]}"; do
  [ -f "$V/values-$s.yaml" ] || die "values 없음: deploy/values/values-$s.yaml"
  files=(-f "$V/values-$s.yaml")
  [ "$MEM_PROFILE" = lite ] && files+=(-f "$V/profile-lite.yaml")
  [ "${OVERRIDES:-}" = test ] && files+=(-f "$V/test-overrides.yaml")
  t="$(last_tag "$s")"
  # 80번 포트를 못 쓰면(HTTP_PORT=8080) 결제 후 돌아올 주소도 그 포트로
  extra=()
  if [ "$BASE_URL" != "http://localhost" ]; then
    case "$s" in
      payment|notification) extra+=(--set "env.PUBLIC_BASE_URL=$BASE_URL") ;;
      mock-pg) extra+=(--set "env.ALLOWED_REDIRECT_ORIGINS=$BASE_URL") ;;
    esac
  fi
  # --force-conflicts: make dev(Tilt)가 바꾼 필드도 helm이 다시 가져온다(server-side apply 충돌 방지)
  log "helm upgrade --install $s (tag $t${OVERRIDES:+, overrides $OVERRIDES})"
  hm upgrade --install "$s" "$REPO_ROOT/deploy/charts/service" -n seatline "${files[@]}" \
    --set image.tag="$t" "${extra[@]}" --force-conflicts --wait --timeout 5m >/dev/null || die "deploy 실패: $s (kubectl -n seatline describe pod -l app=$s)"
done
ok "deploy 완료: ${svcs[*]}"
