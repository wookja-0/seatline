# 보안·인증·비밀값

사용자 JWT와 입장 토큰은 모두 RS256으로 서명하고, 비밀값은 `make secrets`가 로컬 `.secrets/`(gitignore)에 만들어 커밋하지 않습니다. 이 문서에서는 비밀번호 저장, 서비스 간 권한, rate limit도 함께 다룹니다.

## 사용자 JWT (user 서비스 발급)

| 항목 | 내용 |
|---|---|
| 서명 | RS256. 키 쌍은 `make secrets`가 만들어 Secret `user-jwt-keys`로 주입. `kid`는 키 생성 시각(`2026-12-13`) |
| 클레임 | `iss=seatline-user`, `aud=seatline`, `sub=userId`, `email`, `name`, `role`(`user`·`admin`), `iat`, `exp`(1시간), `jti` |
| JWKS | `GET /api/auth/.well-known/jwks.json`(공개). Istio `RequestAuthentication`과 각 서비스가 이 JWKS로 검증 |
| 리프레시 토큰 | 없음. 만료되면 web이 401을 받고 `/login?next=`로 이동 |

- 서비스도 직접 검증(Gateway를 거치지 않은 메시 내부 호출 대비). JWKS는 5분 캐시, `kid`가 없으면 즉시 다시 받음

> [!WARNING]
> web은 토큰을 `sessionStorage`(탭 단위)에 저장합니다. XSS 위험을 알고 받아들인 실습용 단순화이고, 개선안은 [web.md](web.md) "인증"에 있습니다.

## 입장 토큰 (queue 발급)

| 항목 | 내용 |
|---|---|
| 서명 | RS256. 키 쌍은 Secret `queue-admission-keys`(user 키와 별개) |
| 클레임 | `iss=seatline-queue`, `aud=seatline-reservation`, `sub=userId`, `showId`, `jti`, `exp`(10분) |
| 검증 | reservation이 queue 내부 JWKS(`GET http://queue.seatline:8080/internal/jwks`)로 검증. `sub`가 사용자 JWT의 `sub`와 같은지, `showId`가 요청과 같은지 확인 |
| 재발급 | 이전 `jti`는 무효. reservation은 `POST /reservations` 때 queue 내부 API `GET /internal/admissions/{showId}/{userId}`로 현재 유효 `jti`와 비교 |

## 비밀번호

- argon2id(memory 19MiB, iterations 2, parallelism 1)
- 평문·해시 로그 기록 금지
- 로그인 실패 응답에 계정 존재 여부를 드러내지 않음

## 서비스 간 권한 (Istio)

| 대상 | 허용 호출자(서비스 계정) | 경로 |
|---|---|---|
| user `/internal/*` | notification | `GET /internal/users/*` |
| event-catalog `/internal/*` | reservation | `GET /internal/shows/*` |
| queue `/internal/*` | reservation | `GET /internal/jwks`, `GET /internal/admissions/*` |
| mock-pg `/v1/*` | payment | 전부 |
| mock-pg `/pg/*` | istio-ingressgateway | 전부 |
| `/healthz`, `/readyz`, `/metrics` | kubelet(sidecar 우회), Prometheus | — |

- Gateway VirtualService는 `/internal/*`, `/v1/*`를 라우팅하지 않음
- `PeerAuthentication` STRICT로 메시 안은 모두 mTLS

## 비밀값

`make secrets`가 처음 한 번 만듭니다. 이미 있으면 건너뛰고, `FORCE=1`이면 다시 만듭니다.

- 생성 대상
  - RSA 키 쌍 2개(user JWT, queue 입장 토큰)
  - Postgres 서비스별 비밀번호, admin·demo 계정 비밀번호
- 저장: `.secrets/`(gitignore)에 파일로 두고, 같은 내용으로 K8s Secret 생성(`kubectl create secret ... --dry-run=client -o yaml | kubectl apply -f -`)

만들어지는 Secret(`scripts/secrets.sh`):

| ns | Secret | 키 | 쓰는 곳 |
|---|---|---|---|
| data | `postgres-admin` | `password` | Postgres, bootstrap Job |
| data | `postgres-app-passwords` | `USER_PW` … `ANALYTICS_PW`, `RESERVATION_RO_PW` | bootstrap Job |
| seatline | `<svc>-db` (user, event-catalog, reservation, expiry-worker, payment, notification, analytics) | `url` | `DATABASE_URL` |
| seatline | `user-jwt-keys`, `queue-admission-keys` | `private.pem`, `public.pem`, `kid` | user, queue |
| seatline | `seed-accounts` | `ADMIN_PASSWORD`, `DEMO_PASSWORD` | seed Job |
| seatline | `notification-slack` (있을 때만) | `SLACK_WEBHOOK_URL` | notification |

- 레포에는 `deploy/**/secret.example.yaml`(키 이름만, 값은 `CHANGE_ME`)만 보관
- `SLACK_WEBHOOK_URL` 같은 외부 비밀값은 `.secrets/slack-webhook`에 직접 넣었을 때만 사용, 없으면 기능 꺼짐

> [!IMPORTANT]
> 커밋 전에 `make secret-scan`(gitleaks)이 통과해야 합니다.

## rate limit

- Gateway `EnvoyFilter` local rate limit, 경로 `/api/queue/*`
  - 토큰 버킷 `max_tokens 400`, `tokens_per_fill 200`, `fill_interval 1s`
  - 초과 시 429
- 나머지 경로는 rate limit 없음(Istio 실험에서만 변경)

## 웹 보안 헤더 (Next.js `headers()`)

| 헤더 | 값 |
|---|---|
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `DENY`(단 `/pg/*`는 mock-pg가 응답하므로 해당 없음) |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

## 테스트

| ID | 내용 | 기대 |
|---|---|---|
| SEC1 | 만료·서명 변조·다른 `aud` 토큰 | 401 |
| SEC2 | 다른 사용자의 예약·결제 조회·취소 | 403 |
| SEC3 | admin 아닌 계정으로 `/api/analytics/*` | 403 |
| SEC4 | 입장 토큰 없이·다른 회차 토큰·재발급 전 토큰으로 예약 | 403 `ADMISSION_EXPIRED` |
| SEC5 | 메시 안 다른 파드에서 `/internal/*`, mock-pg `/v1/*` 호출 | 403 |
| SEC6 | Gateway로 `/internal/*`, `/v1/*` 접근 | 404 |
| SEC7 | `/api/queue/*` 초당 600 요청 | 일부 429 |
| SEC8 | `make secret-scan` | 발견 0건 |
| SEC9 | 로그 전체에서 비밀번호·토큰 문자열 검색 | 0건 |
