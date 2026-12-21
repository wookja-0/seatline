#!/usr/bin/env bash
# make seed: seed Job(catalog → reservation → queue 오픈 시각 → user 순서, initContainers). 여러 번 실행해도 결과가 같다(upsert).
# docs/data-model.md "seed". SEED_RESET=true면 reservation이 먼저 판매·선점을 지우고(make seed-reset), SEED_DEMO=true면 seed 뒤 공연 1을 데모 판매 상태로(make seed-demo).
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/services.sh
. "$REPO_ROOT/scripts/lib/services.sh"
require_cluster
img() { echo "k3d-seatline-registry:5001/$1:$(last_tag "$1")"; }

log "seed Job: catalog_db 공연·좌석 → reservation_db 좌석 상태(+매진 공연 SOLD) → user_db admin·demo 계정"
kc -n seatline delete job seed --ignore-not-found >/dev/null
kc apply -f - >/dev/null <<YAML
apiVersion: batch/v1
kind: Job
metadata:
  name: seed
  namespace: seatline
  labels: { app: seed, app.kubernetes.io/part-of: seatline }
spec:
  backoffLimit: 3
  ttlSecondsAfterFinished: 3600
  template:
    metadata:
      labels: { app: seed }
      annotations: { sidecar.istio.io/inject: "false" }
    spec:
      restartPolicy: Never
      securityContext: { runAsNonRoot: true, runAsUser: 65532, runAsGroup: 65532 }
      initContainers:
        - name: catalog
          image: $(img event-catalog)
          command: ["/app/seed"]
          env:
            - { name: TZ, value: Asia/Seoul }
            - name: DATABASE_URL
              valueFrom: { secretKeyRef: { name: event-catalog-db, key: url } }
        - name: reservation
          image: $(img reservation)
          command: ["/app/seed"]
          env:
            - { name: TZ, value: Asia/Seoul }
            - { name: SEED_RESET, value: "${SEED_RESET:-false}" }
            - { name: SEED_DEMO, value: "${SEED_DEMO:-false}" }
            - name: DATABASE_URL
              valueFrom: { secretKeyRef: { name: reservation-db, key: url } }
        - name: queue
          image: $(img queue)
          command: ["/app/seed"]
          env:
            - { name: TZ, value: Asia/Seoul }
            - { name: REDIS_URL, value: "redis://redis.data.svc:6379/0" }
      containers:
        - name: user
          image: $(img user)
          command: ["node", "dist/seed.js"]
          env:
            - { name: TZ, value: Asia/Seoul }
            - { name: SERVICE_NAME, value: user-seed }
            - name: DATABASE_URL
              valueFrom: { secretKeyRef: { name: user-db, key: url } }
            - name: ADMIN_PASSWORD
              valueFrom: { secretKeyRef: { name: seed-accounts, key: ADMIN_PASSWORD } }
            - name: DEMO_PASSWORD
              valueFrom: { secretKeyRef: { name: seed-accounts, key: DEMO_PASSWORD } }
          resources: { requests: { cpu: 50m, memory: 64Mi }, limits: { memory: 256Mi } }
YAML
if ! kc -n seatline wait --for=condition=complete job/seed --timeout=300s >/dev/null; then
  kc -n seatline logs job/seed --all-containers --tail=20 || true
  die "seed Job 실패: kubectl -n seatline logs job/seed --all-containers"
fi
ok "seed 완료"
