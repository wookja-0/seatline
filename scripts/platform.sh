#!/usr/bin/env bash
# make platform: Istio(+애드온) → Strimzi operator → Kafka·토픽·data·OTel·kafka-ui(kustomize 프로필) → Postgres 계정. 멱등.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
require_cluster
P="$REPO_ROOT/deploy/platform"
STRIMZI_VERSION=1.4.0
case "$MEM_PROFILE" in lite|standard) ;; *) die "MEM_PROFILE=$MEM_PROFILE (lite|standard)" ;; esac

log "namespaces (seatline: istio-injection=enabled)"
kc apply -f "$P/namespaces.yaml" >/dev/null

log "Istio: istioctl install -f deploy/platform/istio/istio.yaml (holdApplicationUntilProxyStarts, OTel 트레이스)"
istioctl install --kubeconfig "$KUBECONFIG" --context "$KCTX" -f "$P/istio/istio.yaml" -y >/dev/null
kc apply -f "$P/istio/telemetry.yaml" >/dev/null

log "Strimzi operator $STRIMZI_VERSION (helm, ns kafka)"
hm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator \
  --version "$STRIMZI_VERSION" -n kafka -f "$P/strimzi/values.yaml" --wait --timeout 5m >/dev/null

log "플랫폼 묶음 적용: kubectl apply -k deploy/platform/profiles/$MEM_PROFILE"
kc apply --server-side --force-conflicts -k "$P/profiles/$MEM_PROFILE" >/dev/null

log "data 대기"
kc -n data rollout status statefulset/postgres --timeout=300s >/dev/null
kc -n data rollout status statefulset/redis --timeout=180s >/dev/null
kc -n data rollout status deploy/mailpit --timeout=180s >/dev/null

log "Postgres 서비스별 DB·계정(postgres-bootstrap Job, 멱등)"
kc -n data delete job postgres-bootstrap --ignore-not-found >/dev/null
kc apply -f "$REPO_ROOT/deploy/data/postgres-bootstrap-job.yaml" >/dev/null
kc -n data wait --for=condition=complete job/postgres-bootstrap --timeout=180s >/dev/null \
  || die "postgres-bootstrap Job 실패: kubectl -n data logs job/postgres-bootstrap"

log "관측 도구 대기"
kc -n observability rollout status deploy/otel-collector --timeout=180s >/dev/null
for d in prometheus grafana jaeger kiali; do kc -n istio-system rollout status "deploy/$d" --timeout=300s >/dev/null; done
kc -n kafka rollout status deploy/kafka-ui --timeout=300s >/dev/null

log "Kafka 대기(처음엔 이미지 pull로 몇 분 걸림)"
wait_exists kafka kafka/seatline-kafka 60
kc -n kafka wait kafka/seatline-kafka --for=condition=Ready --timeout=600s >/dev/null || die "Kafka Ready 실패: kubectl -n kafka describe kafka seatline-kafka"
kc -n kafka wait kafkatopic --all --for=condition=Ready --timeout=180s >/dev/null || die "KafkaTopic Ready 실패"

ip="$(kc -n istio-system get svc istio-ingressgateway -o jsonpath='{.status.loadBalancer.ingress[0].ip}')"
[ -n "$ip" ] || die "istio-ingressgateway 에 LoadBalancer IP 없음"
ok "platform 완료(profile $MEM_PROFILE). 토픽 $(kc -n kafka get kafkatopic --no-headers | wc -l | tr -d ' ')개, ingress $BASE_URL"
