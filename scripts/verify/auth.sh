#!/usr/bin/env bash
# AU6 SEC1 SEC6 I1 I2 (+SEC3 사전 확인): JWKS, Gateway JWT 검증, 내부 경로 비노출, mTLS STRICT, 토큰 필수 경로
set -euo pipefail
# shellcheck source=scripts/lib/http.sh
. "$(cd "$(dirname "$0")/../lib" && pwd)/http.sh"
require_cluster
verify_init auth

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
b64url_d() { local s; s="$(tr '_-' '/+')"; while [ $(( ${#s} % 4 )) -ne 0 ]; do s="$s="; done; printf '%s' "$s" | openssl base64 -d -A; }
# 실제 user 키로 서명한 토큰(만료·다른 aud 만들기용). 값은 출력하지 않는다.
sign_token() { # payloadJSON
  local h p s kid
  kid="$(cat "$SECRETS_DIR/user-jwt/kid")"
  h="$(printf '{"alg":"RS256","typ":"JWT","kid":"%s"}' "$kid" | b64url)"
  p="$(printf '%s' "$1" | b64url)"
  s="$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -sign "$SECRETS_DIR/user-jwt/private.pem" | b64url)"
  printf '%s.%s.%s' "$h" "$p" "$s"
}
claims() { # aud expOffset
  local now; now="$(date +%s)"
  jq -nc --arg sub "$USER_ID" --arg aud "$1" --argjson iat "$now" --argjson exp "$((now + $2))" \
    '{iss:"seatline-user",aud:$aud,sub:$sub,email:"x@example.com",name:"x",role:"user",iat:$iat,exp:$exp,jti:"t"}'
}

au6() {
  new_user
  req GET /api/auth/.well-known/jwks.json; expect "JWKS 공개" 200 || return 1
  local kid; kid="$(jq -r '.keys[0].kid' <<<"$HTTP_BODY")"
  echo "JWKS kid=$kid alg=$(jq -r '.keys[0].alg' <<<"$HTTP_BODY")"
  [ "$kid" = "$(cat "$SECRETS_DIR/user-jwt/kid")" ] || { echo "kid 불일치"; return 1; }
  jq -e '.keys[0] | has("d") | not' <<<"$HTTP_BODY" >/dev/null || { echo "개인키 노출"; return 1; }
  # 토큰 헤더 kid 와 같음
  [ "$(cut -d. -f1 <<<"$TOKEN" | b64url_d | jq -r .kid)" = "$kid" ] || { echo "토큰 kid 다름"; return 1; }
  req GET /api/users/me "" "$TOKEN"; expect "Istio + user 검증(/api/users/me)" 200 || return 1
  req GET /api/reservations "" "$TOKEN"; expect "Istio + reservation(JWKS로 직접 검증)" 200 || return 1
  echo "AU6 ok"
}

sec1() {
  new_user
  local good expired otheraud tampered forged
  good="$(sign_token "$(claims seatline 600)")"
  req GET /api/users/me "" "$good"; expect "직접 서명한 정상 토큰(대조군)" 200 || return 1
  expired="$(sign_token "$(claims seatline -60)")"
  otheraud="$(sign_token "$(claims other 600)")"
  tampered="$(cut -d. -f1 <<<"$TOKEN").$(claims seatline 600 | jq -c '.role="admin"' | b64url).$(cut -d. -f3 <<<"$TOKEN")"
  forged="$(cut -d. -f1-2 <<<"$TOKEN").$(printf 'garbage' | b64url)"
  for path in /api/users/me /api/reservations; do
    req GET "$path" "" "$expired";  expect "만료 $path" 401 || return 1
    req GET "$path" "" "$otheraud"; expect "다른 aud $path" 401 || return 1
    req GET "$path" "" "$tampered"; expect "변조 $path" 401 || return 1
    req GET "$path" "" "$forged";   expect "서명 오류 $path" 401 || return 1
  done
  echo "SEC1 ok"
}

sec6() {
  local p
  for p in /internal/users/0193f000-0000-7000-8000-000000000000 /internal/shows/x /internal/jwks /v1/payments/confirm /v1/sessions; do
    req GET "$p"; expect "Gateway $p" 404 || return 1
    jq -e '.error.code == "NOT_FOUND"' <<<"$HTTP_BODY" >/dev/null || { echo "오류 형식 아님"; return 1; }
  done
  req POST /v1/payments/confirm '{}'; expect "Gateway POST /v1/payments/confirm" 404 || return 1
  echo "SEC6 ok"
}

i1() {
  local pa out
  pa="$(kc -n seatline get peerauthentication default -o jsonpath='{.spec.mtls.mode}')"
  echo "PeerAuthentication seatline/default mode=$pa"; [ "$pa" = STRICT ] || return 1
  # 메시 밖(data ns, sidecar 없음)에서 평문 호출 → 거부
  out="$(kc -n data run "mtls-probe-$RANDOM" --rm -i --restart=Never --quiet --image=curlimages/curl:8.11.1 \
        --overrides='{"spec":{"securityContext":{"runAsNonRoot":true,"runAsUser":100}}}' -- \
        curl -s -m 5 -o /dev/null -w '%{http_code}' http://user.seatline:8080/healthz 2>&1 || true)"
  echo "메시 밖 → user:8080 평문: ${out:-연결 실패}"
  case "$out" in 200*) echo "평문이 통과함"; return 1 ;; esac
  # 메시 안(sidecar 있는 임시 파드) → user: mTLS로 200
  out="$(mesh_curl mesh-probe http://user.seatline:8080/healthz)"
  echo "메시 안 임시 파드 → user: $out"; [ "$out" = 200 ] || return 1
  istioctl --kubeconfig "$KUBECONFIG" --context "$KCTX" x describe pod -n seatline "$(kc -n seatline get pod -l app=user -o jsonpath='{.items[0].metadata.name}')" | tee "$RUN/describe-user.txt" | grep -i "strict" || true
  echo "I1 ok"
}

i2() {
  new_user
  req POST /api/reservations '{"showId":"x","seatIds":[]}'; expect "토큰 없이 POST /api/reservations" 403 || return 1
  req GET /api/reservations; expect "토큰 없이 GET /api/reservations" 403 || return 1
  req GET /api/users/me; expect "토큰 없이 /api/users/me" 403 || return 1
  req GET /api/reservations "" "$TOKEN"; expect "토큰 있으면 통과" 200 || return 1
  req GET /api/events; expect "공개 /api/events" 200 || return 1
  req GET "/api/shows/$(curl -s "$BASE_URL/api/events/$(curl -s "$BASE_URL/api/events?featured=true" | jq -r '.items[0].id')" | jq -r '.shows[0].id')/seats?zone=A"
  expect "공개 /api/shows/{id}/seats" 200 || return 1
  req GET /api/analytics/top-shows "" "$TOKEN"; expect "admin 아닌 토큰으로 /api/analytics" 403 || return 1
  req GET /; [ "$HTTP_STATUS" != 403 ] || { echo "/ 가 403"; return 1; }; echo "ok $HTTP_STATUS / (web 공개)"
  echo "I2 ok"
}

check AU6 "JWKS kid, Istio·서비스 검증 성공" au6
check SEC1 "만료·변조·다른 aud·서명 오류 토큰 401" sec1
check SEC6 "Gateway로 /internal/*, /v1/* 404" sec6
check I1 "mTLS STRICT: 메시 밖 평문 거부, 메시 안 성공" i1
check I2 "토큰 없이 보호 경로 403, 공개 경로 허용" i2
verify_done auth
