#!/usr/bin/env bash
# make secrets: 키·비밀번호를 .secrets/ 에 한 번 만들고(있으면 그대로 둠, FORCE=1 재생성) 같은 값으로 K8s Secret을 만든다.
# docs/security.md "비밀값". 값은 출력하지 않는다.
set -euo pipefail
# shellcheck source=scripts/lib/common.sh
. "$(cd "$(dirname "$0")/lib" && pwd)/common.sh"
require_cluster

FORCE="${FORCE:-0}"
umask 077
mkdir -p "$SECRETS_DIR"/{postgres,user-jwt,queue-admission,accounts,gitea}

gen_pw() { # file
  if [ "$FORCE" = "1" ] || [ ! -s "$1" ]; then
    openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32 | tr -d '\n' > "$1"
    echo "생성 ${1#"$REPO_ROOT"/}"
  fi
}
gen_rsa() { # dir
  if [ "$FORCE" = "1" ] || [ ! -s "$1/private.pem" ]; then
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$1/private.pem" 2>/dev/null
    openssl pkey -in "$1/private.pem" -pubout -out "$1/public.pem"
    TZ=Asia/Seoul date +%Y-%m-%d | tr -d '\n' > "$1/kid"
    echo "생성 ${1#"$REPO_ROOT"/} (RSA 2048, kid $(cat "$1/kid"))"
  fi
}

PG_ROLES=(admin user catalog reservation reservation_ro payment notification analytics)
for r in "${PG_ROLES[@]}"; do gen_pw "$SECRETS_DIR/postgres/$r"; done
gen_pw "$SECRETS_DIR/accounts/admin"
gen_pw "$SECRETS_DIR/accounts/demo"
gen_pw "$SECRETS_DIR/gitea/admin"   # 로컬 Gitea 관리자(make gitops-up이 gitea ns Secret으로 만든다)
gen_rsa "$SECRETS_DIR/user-jwt"
gen_rsa "$SECRETS_DIR/queue-admission"

# --- K8s Secret ------------------------------------------------------------
kc apply -f "$REPO_ROOT/deploy/platform/namespaces.yaml" >/dev/null
apply_secret() { # ns name args...
  local ns="$1" name="$2"; shift 2
  kc -n "$ns" create secret generic "$name" "$@" --dry-run=client -o yaml \
    | kc label --local -f - app.kubernetes.io/part-of=seatline -o yaml \
    | kc apply -f - >/dev/null
  echo "secret $ns/$name"
}
pw() { cat "$SECRETS_DIR/postgres/$1"; }
PG_HOST="postgres.data.svc:5432"
db_url() { # role db
  printf 'postgresql://svc_%s:%s@%s/%s?sslmode=disable' "$1" "$(pw "$1")" "$PG_HOST" "$2"
}

apply_secret data postgres-admin --from-file=password="$SECRETS_DIR/postgres/admin"
apply_secret data postgres-app-passwords \
  --from-file=USER_PW="$SECRETS_DIR/postgres/user" \
  --from-file=CATALOG_PW="$SECRETS_DIR/postgres/catalog" \
  --from-file=RESERVATION_PW="$SECRETS_DIR/postgres/reservation" \
  --from-file=RESERVATION_RO_PW="$SECRETS_DIR/postgres/reservation_ro" \
  --from-file=PAYMENT_PW="$SECRETS_DIR/postgres/payment" \
  --from-file=NOTIFICATION_PW="$SECRETS_DIR/postgres/notification" \
  --from-file=ANALYTICS_PW="$SECRETS_DIR/postgres/analytics"

# 서비스별 DATABASE_URL (Secret <svc>-db, key url)
apply_secret seatline user-db --from-literal=url="$(db_url user user_db)"
apply_secret seatline event-catalog-db --from-literal=url="$(db_url catalog catalog_db)"
apply_secret seatline reservation-db --from-literal=url="$(db_url reservation reservation_db)"
apply_secret seatline expiry-worker-db --from-literal=url="$(db_url reservation_ro reservation_db)"
apply_secret seatline payment-db --from-literal=url="$(db_url payment payment_db)"
apply_secret seatline notification-db --from-literal=url="$(db_url notification notification_db)"
apply_secret seatline analytics-db --from-literal=url="$(db_url analytics analytics_db)"

apply_secret seatline user-jwt-keys \
  --from-file=private.pem="$SECRETS_DIR/user-jwt/private.pem" \
  --from-file=public.pem="$SECRETS_DIR/user-jwt/public.pem" \
  --from-file=kid="$SECRETS_DIR/user-jwt/kid"
apply_secret seatline queue-admission-keys \
  --from-file=private.pem="$SECRETS_DIR/queue-admission/private.pem" \
  --from-file=public.pem="$SECRETS_DIR/queue-admission/public.pem" \
  --from-file=kid="$SECRETS_DIR/queue-admission/kid"
apply_secret seatline seed-accounts \
  --from-file=ADMIN_PASSWORD="$SECRETS_DIR/accounts/admin" \
  --from-file=DEMO_PASSWORD="$SECRETS_DIR/accounts/demo"

# 외부 비밀값: 사용자가 직접 넣었을 때만
if [ -s "$SECRETS_DIR/slack-webhook" ]; then
  apply_secret seatline notification-slack --from-file=SLACK_WEBHOOK_URL="$SECRETS_DIR/slack-webhook"
fi

ok "secrets: .secrets/ 와 K8s Secret 동기화 완료"
