#!/usr/bin/env bash
# CF1: seatline ns 모든 Deployment에 requests·limits·probe 3종·prometheus annotation (docs/config.md)
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/common.sh"
require_cluster
missing="$(kc -n seatline get deploy -o json | jq -r '
  .items[] | .metadata.name as $d | .spec.template as $t |
  ($t.spec.containers[] | select(.name == $d)) as $c |
  [ (if $c.resources.requests.cpu == null then "requests.cpu" else empty end),
    (if $c.resources.requests.memory == null then "requests.memory" else empty end),
    (if $c.resources.limits.memory == null then "limits.memory" else empty end),
    (if $c.startupProbe == null then "startupProbe" else empty end),
    (if $c.livenessProbe == null then "livenessProbe" else empty end),
    (if $c.readinessProbe == null then "readinessProbe" else empty end),
    (if $t.metadata.annotations["prometheus.io/scrape"] != "true" then "prometheus.io/scrape" else empty end),
    (if $t.metadata.labels.version == null then "label version" else empty end),
    (if $t.metadata.labels["app.kubernetes.io/part-of"] != "seatline" then "label part-of" else empty end)
  ] | select(length > 0) | "\($d): \(join(", "))"')"
n="$(kc -n seatline get deploy --no-headers | wc -l | tr -d ' ')"
if [ -n "$missing" ]; then echo "$missing"; die "CF1 누락 있음"; fi
echo "Deployment ${n}개 모두 requests·limits·probe 3종·annotation·라벨 있음"
