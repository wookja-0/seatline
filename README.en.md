<!-- prettier-ignore -->
<div align="center">

<img src="web/app/icon.svg" alt="" width="64">

# seatline

[![CI](https://github.com/wookja-0/seatline/actions/workflows/ci.yml/badge.svg)](https://github.com/wookja-0/seatline/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![runs on k3d](https://img.shields.io/badge/runs%20on-k3d-326ce5)
![Kafka](https://img.shields.io/badge/Kafka-Strimzi%20KRaft-231f20)
![Istio](https://img.shields.io/badge/Istio-1.32-466bb0)
[![load test](https://img.shields.io/badge/load%20test-2%2C000%20users%20%C2%B7%200%20oversold-2ea44f)](docs/loadtest.md)

Ticket-booking microservices on Kafka and Istio, running in a k3d cluster on a laptop.

[Overview](#overview) · [Features](#features) · [Getting started](#getting-started) · [Usage](#usage) · [Demo](docs/demo.md) · [Resources](#resources) · [한국어](README.md)

![seatline home: featured show and upcoming sales](docs/demo/img/home-hero.png)

</div>

seatline takes a concert from opening time to a mailed ticket: a queue in front, seat holds, a two-step
payment against a mock payment gateway (PG), and a saga across ten services. Everything runs locally, so the bad cases
(traffic spikes, failing payments, broken pods) can be forced on purpose and watched in Grafana, Jaeger
and Kiali.

> [!NOTE]
> This is a learning project. Payments go to a mock PG and nothing is deployed publicly. The design notes
> in `docs/` are written in Korean.

## Overview

```mermaid
flowchart LR
  B[Browser] --> GW[Istio gateway]
  GW --> web[web<br/>Next.js]
  GW --> user[user<br/>NestJS]
  GW --> cat[event-catalog<br/>Go]
  GW --> q[queue<br/>Go]
  GW --> res[reservation<br/>Go]
  GW --> pay[payment<br/>NestJS]
  GW --> pg[mock-pg<br/>Go]
  res -- HTTP --> cat
  res -- HTTP --> q
  pay -- HTTP --> pg
  res -- outbox --> K[(Kafka)]
  pay -- outbox --> K
  q --> K
  exp[expiry-worker<br/>Go] --> K
  K --> res
  K --> pay
  K --> cat
  K --> noti[notification<br/>NestJS]
  K --> ana[analytics<br/>FastAPI]
  noti --> mail[Mailpit]
```

A booking goes through four steps:

1. At opening time the **queue** lets a fixed number of people in per second and hands each one a
   short-lived admission token.
2. **reservation** holds up to four seats for five minutes and records the price.
3. The user approves in the **mock PG** window, then **payment** confirms with the PG using an
   idempotency key, so a retry never charges twice.
4. The booking is confirmed and **notification** mails the ticket. Three failed payments or an expired
   hold release the seats instead.

<details>
<summary>Step by step across services and events (sequence diagram)</summary>

```mermaid
sequenceDiagram
  participant U as Browser
  participant Q as queue
  participant R as reservation
  participant K as Kafka
  participant P as payment
  participant G as mock PG
  participant N as notification
  U->>Q: join the queue
  Q-->>U: admission token
  U->>R: hold seats (admission token)
  R->>K: reservation.held (outbox)
  K->>P: keep a copy of the booking
  U->>P: start payment
  U->>G: approve in the checkout window
  U->>P: confirm
  P->>G: confirm (Idempotency-Key)
  P->>K: payment.completed (outbox)
  K->>R: confirm the booking, seats sold
  R->>K: reservation.confirmed
  K->>N: mail the ticket
```

Three failed payments or an expired hold publish `reservation.cancelled` and release the seats (saga compensation).

</details>

![Signing up, waiting in the queue, picking seats, paying and getting a ticket](docs/demo/gif/01-booking.gif)

Each service owns its database. Services talk over Kafka (12 topics) and use HTTP inside the mesh only
where they need an answer right away.

| Seat selection | Mock PG |
|---|---|
| ![Seat map with two seats selected](docs/demo/img/seats.png) | ![Mock PG checkout window](docs/demo/img/mockpg.png) |
| **Ticket** | **Admin sales** |
| ![Booking confirmed, with the ticket](docs/demo/img/result-confirmed.png) | ![Admin sales dashboard](docs/demo/img/admin.png) |

## Features

- **Queue at opening time**: a Redis-backed queue with a per-second admission rate and RS256 admission
  tokens. The gateway rate limit throttles the rush before it reaches the services.
- **Saga with outbox and inbox**: state changes and their events are written in one transaction, and
  consumers record handled event ids, so a redelivered event changes nothing.
- **No double-selling**: the database allows one booking per seat. Seat events carry a version, so the
  Redis seat cache never goes backwards. 2,000 concurrent users, 0 seats oversold.
- **Payment recovery**: a reconciler asks the PG about payments stuck mid-confirm and settles them.
- **Istio**: STRICT mTLS, JWT at the gateway, fault injection, retries, circuit breaking, weighted and
  cookie-based canaries.
- **Observability**: one trace per booking across HTTP and Kafka, four Grafana dashboards, five alert
  rules that send mail to Mailpit.
- **GitOps and autoscaling**: `make release` builds, pushes and lets ArgoCD roll out from a local Gitea.
  [KEDA](docs/operations.md#keda) scales the notification service on Kafka lag: 637 queued tickets drained in about 40 seconds,
  with no mail sent twice or lost.

## Getting started

### Prerequisites

- 16 GB of RAM or more (a lighter profile is picked automatically on 16 GB machines)
- macOS on Apple Silicon with [OrbStack](https://orbstack.dev), or Windows with WSL2 and Docker Desktop
- k3d, kubectl, Helm, istioctl, k6, Tilt, Go, Node.js, Python 3.12 with uv, jq, gitleaks, ShellCheck,
  golangci-lint

Tested with k3d 5.9, Istio 1.32.2, Strimzi 1.4.0 (Kafka 4.4.0), PostgreSQL 17 and Redis 7.4. The optional
GitOps setup installs the Helm charts gitea 12.7.0, argo-cd 10.20.12 and keda 2.21.2.

On macOS:

```sh
brew install k3d kubectl helm istioctl k6 tilt go node python@3.12 uv jq gitleaks bash shellcheck golangci-lint
```

> [!IMPORTANT]
> On Windows, clone the repository inside WSL2 (not under `/mnt/c`), give WSL 10 GB of memory in
> `.wslconfig`, and turn off Docker Desktop's built-in Kubernetes. Run every command from the WSL
> terminal. See [docs/local-setup.md](docs/local-setup.md).

### Run locally

> [!WARNING]
> On macOS, if OrbStack's memory limit is below what the cluster needs, `make doctor` raises it and
> restarts OrbStack, which stops any other containers you have running.

1. Check the machine, tools and container runtime:
   ```sh
   make host doctor
   ```
2. Create the cluster and install the platform (Istio, Kafka, Postgres, Redis, monitoring):
   ```sh
   make cluster-up platform secrets
   ```
3. Build and deploy the services, then load sample shows:
   ```sh
   make build push deploy seed
   make status
   ```
4. Open http://localhost/, sign up and book a seat.

The first run takes 15 to 20 minutes. If port 80 is already taken, `make host` picks 8080 instead and the
app is at http://localhost:8080/.

> [!TIP]
> The mock PG window lets you pick the outcome: approve, card declined or limit exceeded.

The make targets use the kubeconfig inside the repository (`.host/kubeconfig`), so your own
`~/.kube/config` is left alone.

## Usage

### Dashboards

The commands below use plain `kubectl` and `istioctl`, so point them at the cluster first:

```sh
export KUBECONFIG=$PWD/.host/kubeconfig
```

| Tool | How to open |
|---|---|
| Mailpit | `kubectl -n data port-forward svc/mailpit 8025:8025`, then http://localhost:8025 |
| Grafana | `istioctl dashboard grafana --browser=false` |
| Jaeger | `istioctl dashboard jaeger --browser=false`, then http://localhost:16686/jaeger |
| Kiali | `make ui-up`, then `istioctl dashboard kiali --browser=false` |
| API docs (Swagger UI) | http://localhost/api-docs (no command needed; public APIs work with Try it out, others need a token in Authorize) |
| Admin page | sign in as `admin@seatline.local` (password in `.secrets/accounts/admin`), open `/admin` |

| Grafana | Kiali |
|---|---|
| ![Grafana business dashboard](docs/demo/img/grafana-business.png) | ![Kiali service graph](docs/demo/img/kiali-graph.png) |

One seat hold traced across HTTP and Kafka in Jaeger: [screenshot](docs/demo/img/jaeger-trace.png).

### Fault experiments

```sh
make experiment NAME=i5-fault-pg-confirm   # 503 on 30% of payment confirms, 3 s delay on 50%
make experiment-revert NAME=i5
```

| Experiment | Result |
|---|---|
| Gateway rate-limit bucket cut to 40 tokens, refilled at 20/s | 254 of 300 burst requests got 429; the queue page backs off and retries |
| 503 and delay on payment confirms | Found a real bug: the payment service choked on Envoy's plain-text 503. After the fix, 6 of 20 failed cleanly with a retry prompt |
| 2 s timeout, 2 retries, PG failing 50% | 4 of 10 payments retried; the PG still approved each payment once |
| Circuit breaker on one broken PG pod | The broken pod was ejected only once confirm calls had their own subset; then 17 of 20 succeeded |
| event-catalog canary 10 / 50 / 100% | 11.4% (n=3,200), 53%, 100% |
| UI canary by cookie | `canary=1` always got `web v2` |

Full notes: [docs/experiments.md](docs/experiments.md).

### Load test

```sh
make loadtest VUS=2000
```

2,000 users sign in, queue, pick seats and pay at the same moment. On a 16 GB laptop: queue API p95 5 ms,
booking API p95 32 ms, 0 seats oversold, and every confirmed booking so far (4,542 on the cluster) got
exactly one ticket mail. Every run, and every failure on the way there, is in
[docs/loadtest.md](docs/loadtest.md).

### GitOps (optional)

The basic setup above deploys with Helm directly. To practice GitOps instead, install a Git server
(Gitea), ArgoCD and KEDA inside the cluster:

```sh
make gitops-up   # once: Gitea, ArgoCD and KEDA inside the cluster
make release     # after each commit: build, push, bump the image tag, let ArgoCD roll out
```

Both refuse to run with uncommitted changes. `make loadtest` appends a row to `docs/loadtest.md`, so commit it
after a load test.

### Tests

| Layer | Tools | Command |
|---|---|---|
| Unit and integration | Go `testing`, Jest, pytest, Vitest, testcontainers | `make test test-int` |
| Contracts | JSON Schema (12 events), OpenAPI (7 APIs) | `make contract` |
| Against the cluster | bash, curl, kubectl (54 checks) | `make verify-all` |
| Browser | Playwright (16 scenarios, S1–S16) | `make e2e` |
| Load | k6 | `make loadtest` |

`make e2e` downloads Chromium on its first run; on WSL also run `cd web && sudo npx playwright install-deps chromium`
once. Five scenarios need an experiment or an environment variable and are skipped by a plain `make e2e`:
hold expiry (S7, S8), the filled queue (S13), the UI canary (S15) and fault injection (S16). See
[docs/testing.md](docs/testing.md).

Run `make verify-all` before turning on GitOps. Two checks (CF3, X3) redeploy with temporary settings through
`make deploy`, which is blocked in GitOps mode because ArgoCD would revert it.

### Known limitations

- Tested on a single laptop only. The 2,000 concurrent users in the load test are the ceiling of a 16 GB machine,
  not a measure of the service's capacity.
- Kafka runs as a single broker, so replication and broker failures are not tested.
- There are no refresh tokens; you have to log in again after an hour.
- CI (GitHub Actions) runs only lint, unit, integration and contract tests and a secret scan. Cluster checks, E2E
  and load tests have to be run against a local cluster.
- GitOps watches the Gitea server inside the cluster, so pushing to GitHub does not deploy anything.

## Resources

- [Demo](docs/demo.md): every screenshot and GIF
- [Architecture](docs/architecture.md): services, namespaces, repository layout
- [API](docs/api.md): paths, requests, responses, error codes; browse them in Swagger UI at http://localhost/api-docs while the cluster runs
- [Domain flows](docs/domain-flows.md): seat, booking and payment states, saga, race conditions
- [Events](docs/events.md) and [Kafka](docs/kafka.md): payloads, topics, partition keys
- [Istio](docs/istio.md): routing, mTLS, authorization, experiments
- [Observability](docs/observability.md): traces, metrics, dashboards, alerts
- [Operations](docs/operations.md): every Makefile target
- [Experiments](docs/experiments.md) and [load tests](docs/loadtest.md): raw results
