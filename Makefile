SHELL := /bin/sh

.PHONY: install lint test up down up-observability down-observability migrate seed smoke k6 logs validate-k8s helm-template terraform-fmt terraform-plan-dev k8s-dev sync-gateway-config mesh-render policy-render external-secrets-render keda-render opensearch-addon-render

install:
	npm install

lint:
	npm run lint

test:
	npm run test

up:
	docker compose up --build -d

down:
	docker compose down -v

up-observability:
	docker compose -f docker-compose.yml -f docker-compose.observability.yml up --build -d

down-observability:
	docker compose -f docker-compose.yml -f docker-compose.observability.yml down -v

migrate:
	npm run migrate:all

seed:
	npm run seed:dev

smoke:
	npm run test:smoke

k6:
	k6 run scripts/load-tests/checkout-flow.js

gateway-curl-tests:
	powershell -ExecutionPolicy Bypass -File scripts/gateway-curl-tests.ps1

sync-gateway-config:
	powershell -ExecutionPolicy Bypass -File scripts/sync-gateway-config.ps1

logs:
	docker compose logs -f --tail=100

validate-k8s:
	kubectl kustomize infra/k8s/overlays/dev > /tmp/msep-dev.yaml
	helm template microservices-ecommerce-platform infra/helm/microservices-ecommerce-platform > /tmp/msep-helm.yaml

mesh-render:
	kubectl kustomize infra/service-mesh/istio > /tmp/msep-istio.yaml

policy-render:
	kubectl kustomize infra/policy/kyverno/policies > /tmp/msep-kyverno.yaml

external-secrets-render:
	kubectl kustomize infra/k8s/overlays/dev > /tmp/msep-dev-secrets.yaml

keda-render:
	kubectl kustomize infra/autoscaling/keda > /tmp/msep-keda.yaml

opensearch-addon-render:
	kubectl kustomize infra/addons/opensearch > /tmp/msep-opensearch.yaml

helm-template:
	helm template microservices-ecommerce-platform infra/helm/microservices-ecommerce-platform

terraform-fmt:
	terraform -chdir=infra/terraform/environments/dev fmt -recursive

terraform-plan-dev:
	terraform -chdir=infra/terraform init
	terraform -chdir=infra/terraform plan -var-file=environments/dev/terraform.tfvars.example

k8s-dev:
	kubectl apply -k infra/k8s/overlays/dev
