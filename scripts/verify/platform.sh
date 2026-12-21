#!/usr/bin/env bash
# PL2–PL9 클러스터 검증(플랫폼, ID는 docs/testing.md "테스트 ID"). PL1(처음부터 두 번)은 PL1=1 일 때만:
#   클러스터를 지우고 다시 만드므로 다른 작업이 없을 때만 실행한다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/common.sh"
# shellcheck source=scripts/lib/result.sh
. "$REPO_ROOT/scripts/lib/result.sh"

RUN="$ARTIFACTS/verify/platform-$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
mkdir -p "$RUN"
rel() { echo "${1#"$REPO_ROOT"/}"; }
fails=()
check() { # ID 설명 함수 — 하위 셸에서 set -e 를 켠 채 실행(조건문 안이면 set -e 가 꺼진다)
  local id="$1" desc="$2" fn="$3" out="$RUN/$1.log" rc
  set +e
  ( set -e; "$fn" ) >"$out" 2>&1
  rc=$?
  set -e
  if [ "$rc" = 0 ]; then record "$id" PASS "$desc" "$(rel "$out")"
  else record "$id" FAIL "$desc: $(tail -1 "$out")" "$(rel "$out")"; fails+=("$id"); fi
}
svc_get() { kc get --raw "/api/v1/namespaces/$1/services/$2/proxy$3"; }   # API 서버 서비스 프록시(포트포워드 없이)

pl1() {
  local t0
  t0=$(date +%s); make -C "$REPO_ROOT" cluster-down
  make -C "$REPO_ROOT" cluster-up
  make -C "$REPO_ROOT" platform; echo "1차 cluster-up+platform $(( $(date +%s) - t0 ))s"
  t0=$(date +%s); make -C "$REPO_ROOT" cluster-up platform; echo "2차(멱등) $(( $(date +%s) - t0 ))s"
}

pl2() {
  require_cluster
  kc -n kafka wait kafka/seatline-kafka --for=condition=Ready --timeout=10s
  # docs/kafka.md 표에서 기대 파티션 수를 읽는다
  local expected actual n
  expected="$(awk -F'|' '/^\| `[a-z.-]+` \| [0-9]+ \|/ { gsub(/[ `]/, "", $2); gsub(/ /, "", $3); print $2, $3 }' "$REPO_ROOT/docs/kafka.md" | sort)"
  actual="$(kc -n kafka get kafkatopic -o json | jq -r '.items[] | select(.status.conditions[]? | .type=="Ready" and .status=="True") | "\(.spec.topicName) \(.spec.partitions)"' | sort)"
  echo "기대:"; echo "$expected"; echo "실제(Ready):"; echo "$actual"
  n="$(echo "$expected" | grep -c .)"
  [ "$n" -eq 12 ] || { echo "docs/kafka.md 토픽 수 $n != 12"; return 1; }
  [ "$expected" = "$actual" ] || { echo "토픽·파티션이 docs/kafka.md와 다름"; return 1; }
  # 브로커 실제 파티션 수도 확인
  local kpod; kpod="$(kc -n kafka get pod -l strimzi.io/cluster=seatline-kafka,strimzi.io/kind=Kafka -o name | head -1)"
  kc -n kafka exec "$kpod" -- /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --describe --exclude-internal \
    | awk '/PartitionCount/ { for (i=1;i<=NF;i++) { if ($i=="Topic:") t=$(i+1); if ($i=="PartitionCount:") p=$(i+1) } print t, p }' | sort > "$RUN/broker-topics.txt"
  diff <(echo "$expected") "$RUN/broker-topics.txt" || { echo "브로커 토픽이 docs/kafka.md와 다름"; return 1; }
  echo "kafkaExporter: $(kc -n kafka get deploy seatline-kafka-kafka-exporter -o jsonpath='{.status.availableReplicas}')"
  [ "$(kc -n kafka get deploy seatline-kafka-kafka-exporter -o jsonpath='{.status.availableReplicas}')" = "1" ] || { echo "kafkaExporter 없음"; return 1; }
  echo "PL2 ok"
}

pl3() {
  require_cluster
  istioctl version --kubeconfig "$KUBECONFIG" --context "$KCTX"
  local cv dv
  cv="$(istioctl version --remote=false --short 2>/dev/null | awk '{print $NF}')"
  dv="$(kc -n istio-system get deploy istiod -o jsonpath='{.spec.template.spec.containers[0].image}' | sed 's/.*://')"
  [ "$cv" = "$dv" ] || { echo "istioctl $cv != istiod $dv"; return 1; }
  kc -n istio-system wait deploy/istiod deploy/istio-ingressgateway --for=condition=Available --timeout=10s
  # IST0101(참조 호스트 없음)은 아직 배포 전인 서비스 라우트 때문이라 VirtualService seatline 에 한해 무시
  istioctl analyze --kubeconfig "$KUBECONFIG" --context "$KCTX" -n seatline --failure-threshold Error --suppress "IST0101=VirtualService seatline.seatline"
  [ "$(kc get ns seatline -o jsonpath='{.metadata.labels.istio-injection}')" = "enabled" ] || { echo "seatline ns 주입 라벨 없음"; return 1; }
  for ns in kafka data observability; do
    [ "$(kc get ns "$ns" -o jsonpath='{.metadata.labels.istio-injection}')" = "disabled" ] || { echo "$ns ns 주입이 disabled 아님"; return 1; }
  done
  kc -n istio-system get cm istio -o jsonpath='{.data.mesh}' > "$RUN/mesh.yaml"
  grep -q 'holdApplicationUntilProxyStarts: true' "$RUN/mesh.yaml" || { echo "holdApplicationUntilProxyStarts 없음"; return 1; }
  echo "PL3 ok (istio $dv)"
}

pl4() {
  require_cluster
  local dbs roles db
  dbs="$(kc -n data exec postgres-0 -- psql -U postgres -tAc "select datname from pg_database where datname like '%\_db' order by 1")"
  echo "DB: $(echo "$dbs" | tr '\n' ' ')"
  for db in user_db catalog_db reservation_db payment_db notification_db analytics_db; do
    grep -qx "$db" <<<"$dbs" || { echo "DB 없음: $db"; return 1; }
  done
  [ "$(echo "$dbs" | grep -c .)" -eq 6 ] || { echo "DB 수가 6이 아님"; return 1; }
  # 서비스 계정으로 실제 접속(Secret <svc>-db url) + timezone
  for svc in user event-catalog reservation expiry-worker payment notification analytics; do
    url="$(kc -n seatline get secret "$svc-db" -o jsonpath='{.data.url}' | base64 -d)"
    tz="$(kc -n data exec postgres-0 -- psql "${url/postgres.data.svc/localhost}" -tAc 'show timezone')"
    echo "$svc 접속 ok, timezone=$tz"
    [ "$tz" = "Asia/Seoul" ] || { echo "$svc timezone $tz"; return 1; }
  done
  # 격리: user 계정으로 catalog_db 접속 불가
  url="$(kc -n seatline get secret user-db -o jsonpath='{.data.url}' | base64 -d)"
  url="${url/postgres.data.svc/localhost}"
  if kc -n data exec postgres-0 -- psql "${url/\/user_db?/\/catalog_db?}" -tAc 'select 1' >/dev/null 2>&1; then
    echo "svc_user 가 catalog_db 에 접속됨(격리 실패)"; return 1
  fi
  echo "격리 ok: svc_user → catalog_db 거부"
  roles="$(kc -n data exec postgres-0 -- psql -U postgres -tAc "select rolname from pg_roles where rolname like 'svc\_%' order by 1" | tr '\n' ' ')"
  echo "계정: $roles"
  [ "$(kc -n data exec redis-0 -- redis-cli ping)" = "PONG" ] || { echo "Redis PING 실패"; return 1; }
  echo "Redis PONG, AOF=$(kc -n data exec redis-0 -- redis-cli config get appendonly | tail -1)"
  svc_get data mailpit:8025 /readyz >/dev/null || { echo "Mailpit /readyz 실패"; return 1; }
  echo "Mailpit /readyz 200"
  echo "PL4 ok"
}

pl5() {
  require_cluster
  [ "$MEM_PROFILE" = "lite" ] && "$REPO_ROOT/scripts/ui.sh" up
  local rc=0
  probe() { # 이름 ns svc:port path
    if svc_get "$2" "$3" "$4" >/dev/null 2>&1; then echo "200 $1 ($2/$3$4)"; else echo "실패 $1 ($2/$3$4)"; rc=1; fi
  }
  probe otel-collector observability otel-collector:13133 /
  probe jaeger istio-system tracing:80 /jaeger/api/services
  probe prometheus istio-system prometheus:9090 /-/ready
  probe grafana istio-system grafana:3000 /api/health
  probe kiali istio-system kiali:20001 /kiali/healthz
  probe kafka-ui kafka kafka-ui:8080 /actuator/health
  # OTel → Jaeger 경로: collector 자신의 트레이스가 아니라 Istio(Envoy) 트레이스가 들어오는지는 O1(make verify FEATURE=observability)에서 본다
  [ "$MEM_PROFILE" = "lite" ] && "$REPO_ROOT/scripts/ui.sh" down
  return $rc
}

pl6() {
  require_cluster
  local h1 h2 s
  "$REPO_ROOT/scripts/secrets.sh"
  h1="$(find "$SECRETS_DIR" -type f | sort | xargs cat | shasum -a 256)"
  "$REPO_ROOT/scripts/secrets.sh"
  h2="$(find "$SECRETS_DIR" -type f | sort | xargs cat | shasum -a 256)"
  [ "$h1" = "$h2" ] || { echo ".secrets 값이 다시 실행 후 바뀜"; return 1; }
  echo ".secrets 해시 유지 ${h1%% *}"
  for s in data/postgres-admin data/postgres-app-passwords seatline/user-db seatline/event-catalog-db seatline/reservation-db \
           seatline/expiry-worker-db seatline/payment-db seatline/notification-db seatline/analytics-db \
           seatline/user-jwt-keys seatline/queue-admission-keys seatline/seed-accounts; do
    kc -n "${s%%/*}" get secret "${s#*/}" >/dev/null || { echo "Secret 없음: $s"; return 1; }
    echo "Secret $s"
  done
  # K8s 값 = 파일 값
  [ "$(kc -n data get secret postgres-admin -o jsonpath='{.data.password}' | base64 -d)" = "$(cat "$SECRETS_DIR/postgres/admin")" ] \
    || { echo "Secret 값이 .secrets 와 다름"; return 1; }
  # 레포에 비밀값 없음(.secrets 는 gitignore)
  git -C "$REPO_ROOT" check-ignore -q .secrets/postgres/admin || { echo ".secrets 가 gitignore 아님"; return 1; }
  echo "PL6 ok"
}

pl7() {
  local out; out="$("$REPO_ROOT/scripts/status.sh" 2>&1)"; echo "$out"
  grep -qiE '^error|FAIL ' <<<"$out" && { echo "status 출력에 오류"; return 1; }
  for sec in "## 노드" "## 파드" "## Kafka 토픽" "## 컨슈머 lag" "## 최근 실패 테스트"; do
    grep -q "$sec" <<<"$out" || { echo "섹션 없음: $sec"; return 1; }
  done
  echo "PL7 ok"
}

pl8() {
  "$REPO_ROOT/scripts/host/doctor.sh"
  . "$REPO_ROOT/.host/host.env"
  case "$HOST_OS" in
    macos) [ "$(docker context show)" = "orbstack" ] || { echo "context != orbstack"; return 1; } ;;
  esac
  [ "$BUILTIN_K8S" = "off" ] || { echo "내장 k8s 켜짐"; return 1; }
  echo "PL8 ok"
}

pl9() {
  local a b keys k v real diff
  "$REPO_ROOT/scripts/host/detect.sh" --quiet; a="$(cat "$REPO_ROOT/.host/host.env")"
  "$REPO_ROOT/scripts/host/detect.sh" --quiet; b="$(cat "$REPO_ROOT/.host/host.env")"
  echo "$a"
  [ "$a" = "$b" ] || { echo "두 번 실행 결과가 다름"; return 1; }
  keys="HOST_OS ARCH SUPPORTED HOST_MEM_GIB RUNTIME DOCKER_CONTEXT RUNTIME_MEM_GIB RUNTIME_MEM_TARGET_GIB BUILTIN_K8S REPO_ON_MNT HTTP_PORT MEM_PROFILE TOOLS_ON_HOST"
  [ "$(grep -c '=' <<<"$a")" -eq 13 ] || { echo "키 수가 13이 아님"; return 1; }
  for k in $keys; do grep -q "^$k=" <<<"$a" || { echo "키 없음: $k"; return 1; }; done
  allowed() { v="$(grep "^$1=" <<<"$a" | cut -d= -f2-)"; grep -Eqx "$2" <<<"$v" || { echo "$1=$v 허용 밖"; return 1; }; }
  allowed HOST_OS 'macos|wsl2|linux|windows-native|unsupported'
  allowed RUNTIME 'orbstack|docker-desktop|docker-engine|colima|rancher-desktop|not-running|none'
  allowed MEM_PROFILE 'lite|standard'
  allowed RUNTIME_MEM_TARGET_GIB '10|12'
  allowed BUILTIN_K8S 'off|orbstack|docker-desktop'
  allowed REPO_ON_MNT 'yes|no'
  allowed HTTP_PORT '80|8080'
  allowed TOOLS_ON_HOST 'yes|no'
  allowed SUPPORTED 'yes|no'
  allowed HOST_MEM_GIB '[0-9]+\.[0-9]'
  allowed RUNTIME_MEM_GIB '[0-9]+\.[0-9]'
  v="$(grep '^HOST_MEM_GIB=' <<<"$a" | cut -d= -f2)"
  case "$(uname -s)" in
    Darwin) real="$(sysctl -n hw.memsize | awk '{ printf "%.2f", $1/1073741824 }')" ;;
    *) if grep -qi microsoft /proc/version; then real="$(powershell.exe -NoProfile -Command '(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory' | tr -dc '0-9' | awk '{ printf "%.2f", $1/1073741824 }')"
       else real="$(awk '/MemTotal/ { printf "%.2f", $2/1048576 }' /proc/meminfo)"; fi ;;
  esac
  diff="$(awk -v a="$v" -v b="$real" 'BEGIN { d=a-b; if (d<0) d=-d; print d }')"
  echo "HOST_MEM_GIB=$v 실제=$real 차이=$diff"
  awk -v d="$diff" 'BEGIN { exit !(d <= 0.5) }' || { echo "메모리 차이 > 0.5"; return 1; }
  # MEM_PROFILE이 기기 전체 메모리 기준
  local want; want="$(awk -v r="$real" 'BEGIN { print (int(r) < 24) ? "lite" : "standard" }')"
  [ -n "${MEM_PROFILE_FORCED:-}" ] || allowed MEM_PROFILE "$want"
  echo "PL9 ok"
}

[ "${PL1:-0}" = "1" ] && check PL1 "cluster-down → cluster-up+platform 처음부터, 두 번째 실행 멱등" pl1
check PL9 "make host: 키 13개·허용값·메모리 일치·두 번 같음" pl9
check PL8 "make doctor 통과" pl8
check PL2 "Kafka Ready, 토픽 12개 Ready, 파티션 docs/kafka.md 일치" pl2
check PL3 "Istio control plane, seatline 주입 라벨, holdApplicationUntilProxyStarts" pl3
check PL4 "Postgres DB 6개·계정·격리, Redis PING, Mailpit readyz" pl4
check PL5 "OTel·Jaeger·Prometheus·Grafana·Kiali·kafka-ui 200" pl5
check PL6 "make secrets 생성·Secret 존재·재실행 값 유지" pl6
check PL7 "make status 오류 없이 요약" pl7

echo "근거: $(rel "$RUN")"
[ "${#fails[@]}" -eq 0 ] || die "platform 실패: ${fails[*]}"
ok "platform 검증 통과"
