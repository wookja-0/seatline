# seatline Makefile — 타깃 목록의 기준은 docs/operations.md 표다.
# 레시피는 scripts/ 의 bash 5 스크립트를 부른다(#!/usr/bin/env bash). macOS 기본 make(3.81)에서도 돈다.

.DEFAULT_GOAL := help
HOST_ENV := .host/host.env

# 호스트 판별 결과(HOST_OS, MEM_PROFILE, HTTP_PORT ...). 없으면 먼저 만든다.
ifeq ($(wildcard $(HOST_ENV)),)
$(shell scripts/host/detect.sh --quiet)
endif
include $(HOST_ENV)
export

BUILD_JOBS ?= $(if $(filter lite,$(MEM_PROFILE)),1,2)
OVERRIDES ?=

.PHONY: help host doctor cluster-up cluster-down platform ui-up ui-down secrets status verify verify-all \
	build push deploy seed seed-demo seed-reset dev lint test test-int secret-scan e2e dlq-replay contract loadtest experiment experiment-revert gitops-up release

help: ## 타깃 목록
	@grep -E '^[a-zA-Z_-]+:.*?## ' Makefile | awk -F':.*?## ' '{ printf "  %-16s %s\n", $$1, $$2 }'

host: ## 이 기기 판별 → .host/host.env, host.json
	@scripts/host/detect.sh

doctor: ## 런타임·도구·context·inotify·포트 점검(분기표 자동 조치 포함)
	@scripts/host/doctor.sh

cluster-up: ## doctor → inotify → k3d 클러스터 생성(멱등)
	@scripts/cluster.sh up

cluster-down: ## k3d 클러스터 삭제
	@scripts/cluster.sh down

platform: secrets ## Istio·애드온·Strimzi·Kafka·토픽·data·OTel·kafka-ui 설치(멱등)
	@scripts/platform.sh

ui-up: ## (lite) Kiali·kafka-ui replicas 1
	@scripts/ui.sh up

ui-down: ## (lite) Kiali·kafka-ui replicas 0
	@scripts/ui.sh down

secrets: ## 키·비밀번호 생성 → .secrets/ + K8s Secret (FORCE=1 재생성)
	@scripts/secrets.sh

status: ## 노드·파드·토픽·컨슈머 lag·최근 실패 테스트 요약
	@scripts/status.sh

verify: ## scripts/verify/$(FEATURE).sh 하나 실행
	@test -n "$(FEATURE)" || { echo "FAIL FEATURE= 가 필요함"; exit 1; }
	@scripts/verify/$(FEATURE).sh

verify-all: ## scripts/verify/*.sh 를 정해진 순서로(실패해도 끝까지)
	@scripts/verify-all.sh

build: ## 이미지 빌드(태그 dev + git SHA). SVC=a,b 로 일부만
	@scripts/build.sh

push: ## localhost:5001 로 push. SVC=
	@scripts/push.sh

deploy: ## 공통 chart로 배포 + Istio 라우팅·정책. SVC=, OVERRIDES=test
	@scripts/deploy.sh

seed: ## seed Job(공연 8개, 좌석, 계정). 멱등
	@scripts/seed.sh

seed-demo: ## 데모 화면과 같은 판매 상태(공연 1 잔여 312/541, 판매 현황 수치). 되돌리기 make seed-reset
	@scripts/seed-demo.sh

seed-reset: ## 판매·선점·결제·분석·대기열을 지우고 seed 직후 좌석 상태로(테스트 전, 부하 뒤)
	@scripts/seed-reset.sh

dev: ## Tilt 개발 루프
	@scripts/dev.sh up

lint: ## golangci-lint, eslint, ruff, shellcheck, helm lint. SVC=
	@scripts/svc-run.sh lint

test: ## 단위 테스트. SVC=
	@scripts/svc-run.sh test

test-int: ## 통합 테스트(testcontainers). SVC=
	@scripts/svc-run.sh test-int

secret-scan: ## gitleaks(커밋 이력 + 작업 트리)
	@scripts/secret-scan.sh

e2e: ## Playwright 회귀(web/e2e)
	@scripts/e2e.sh

dlq-replay: ## notification.dlq 재처리(DRY_RUN=1 지원)
	@scripts/ops/dlq-replay.sh

contract: ## 이벤트 계약(K1·K2) + OpenAPI(K3)
	@scripts/contract.sh

gitops-up: ## 로컬 Gitea + ArgoCD + KEDA 설치, 레포 push, app-of-apps 등록
	@scripts/gitops.sh

release: ## 이미지 빌드·push(SHA 태그) → values 태그 커밋 → Gitea push → ArgoCD 롤아웃 [SVC=]
	@scripts/release.sh

loadtest: ## k6 오픈 러시(VUS=1000) + 정합성 + docs/loadtest.md 기록
	@scripts/loadtest.sh

experiment: ## Istio 실험 적용(NAME=i5-fault-pg-confirm 등, deploy/istio/experiments)
	@scripts/experiment.sh apply

experiment-revert: ## Istio 실험 원복(NAME=i5 처럼 접두어)
	@scripts/experiment.sh revert



