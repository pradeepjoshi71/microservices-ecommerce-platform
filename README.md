# microservices-ecommerce-platform

`microservices-ecommerce-platform` is a production-representative e-commerce migration project built for a DevOps and Cloud Engineering portfolio. It demonstrates a realistic microservices application, Docker-based local development, Kubernetes deployments, Helm packaging, Terraform-based AWS infrastructure, GitHub Actions CI, Argo CD GitOps, Argo Rollouts progressive delivery, centralized observability, security scanning, autoscaling, and day-2 operational documentation.

## Architecture summary
- Frontend: Next.js storefront and operator demo shell
- API edge: Kong Gateway in db-less mode enforcing JWT validation, route policies, CORS, request transformation, and rate limiting
- East-west traffic: Istio service mesh providing mTLS, workload identity, retries, timeouts, and circuit breaking
- Compatibility layer: Node.js `edge-service` retained for phased migration and internal proxy patterns
- Core microservices: auth, product, cart, order, inventory, payment, notification
- Data plane: PostgreSQL, Redis, RabbitMQ, optional OpenSearch
- Platform: Docker Compose, Kubernetes, Helm, Terraform, GitHub Actions, Argo CD, Argo Rollouts, KEDA
- Observability: Prometheus, Grafana, Loki, Promtail, OpenTelemetry, Tempo
- Security: non-root containers, External Secrets Operator aligned to AWS Secrets Manager, Kyverno governance, Syft, Grype, Cosign, RBAC, NetworkPolicies, and gateway edge controls

## Service map
- `frontend`: customer-facing UI and demo shell
- `kong-gateway`: primary north-south API gateway for `/api/v1/*`
- `edge-service`: compatibility edge proxy retained for migration and internal gateway patterns
- `auth-service`: signup, login, JWT issuance, and profile lookup
- `product-service`: product catalog APIs and admin seed endpoints
- `cart-service`: Redis-backed shopping cart APIs
- `order-service`: checkout orchestration, payment calls, and order persistence
- `inventory-service`: stock validation, reservation, and async inventory events
- `payment-service`: mock payment authorization with success and failure paths
- `notification-service`: async event consumer for order and user notifications

## Repository structure
```text
.
|-- frontend
|-- services
|   |-- edge-service
|   |-- auth-service
|   |-- product-service
|   |-- cart-service
|   |-- order-service
|   |-- inventory-service
|   |-- payment-service
|   `-- notification-service
|-- packages
|   `-- shared
|-- infra
|   |-- gateway
|   |   `-- kong
|   |-- addons
|   |-- autoscaling
|   |-- dr
|   |-- finops
|   |-- identity
|   |-- service-mesh
|   |   `-- istio
|   |-- terraform
|   |-- k8s
|   |-- helm
|   |-- argocd
|   `-- rollouts
|-- observability
|   |-- prometheus
|   |-- grafana
|   |-- loki
|   |-- otel
|   `-- tempo
|-- docs
|-- scripts
|-- .github/workflows
|-- docker-compose.yml
|-- docker-compose.observability.yml
`-- Makefile
```

## Implementation phases

### Phase 1: application skeleton, local dev, and starter docs
Files created:
- `frontend/`
- `services/*`
- `packages/shared/`
- `docker-compose.yml`
- `.env.example`
- `Makefile`
- `scripts/migrations/*`
- `scripts/seed/dev-seed.mjs`
- `scripts/smoke-tests/api-smoke.mjs`

Why it matters:
- Establishes a realistic monorepo with shared middleware, structured logging, correlation IDs, health checks, and DB-backed domain services.
- Gives reviewers a full browse-to-order flow instead of disconnected toy services.
- Makes local demos repeatable with one compose stack and seeded data.

Commands:
```bash
npm install
docker compose up --build -d
node scripts/seed/dev-seed.mjs
node scripts/smoke-tests/api-smoke.mjs
```

### Phase 2: Kubernetes manifests, Helm, and API edge
Files created:
- `infra/k8s/base/*`
- `infra/k8s/overlays/dev/*`
- `infra/k8s/overlays/staging/*`
- `infra/k8s/overlays/prod/*`
- `infra/helm/microservices-ecommerce-platform/*`
- `infra/gateway/kong/kong.yml`

Why it matters:
- Shows production-style separation between base manifests and environment overlays.
- Adds Kong Gateway, readiness and liveness probes, HPA, PDBs, NetworkPolicies, RBAC, ingress, and platform services.
- Provides both raw Kustomize and Helm delivery paths while keeping edge policy config declarative.

Commands:
```bash
kubectl kustomize infra/k8s/overlays/dev
kubectl apply -k infra/k8s/overlays/dev
helm lint infra/helm/microservices-ecommerce-platform
helm template microservices-ecommerce-platform infra/helm/microservices-ecommerce-platform
```

### Phase 3: Terraform for AWS-oriented infrastructure
Files created:
- `infra/terraform/*.tf`
- `infra/terraform/modules/vpc/*`
- `infra/terraform/modules/iam/*`
- `infra/terraform/modules/ecr/*`
- `infra/terraform/modules/eks/*`
- `infra/terraform/modules/s3/*`
- `infra/terraform/environments/*/terraform.tfvars.example`

Why it matters:
- Models the networking, IAM, registry, bucket, and EKS building blocks expected in a cloud engineering role.
- Demonstrates environment-aware infra design instead of one flat Terraform file.
- Includes GitHub Actions OIDC access patterns for AWS deployments.

Commands:
```bash
terraform -chdir=infra/terraform init
terraform -chdir=infra/terraform plan -var-file=environments/dev/terraform.tfvars.example
terraform -chdir=infra/terraform apply -var-file=environments/dev/terraform.tfvars
```

### Phase 4: CI/CD and GitOps
Files created:
- `.github/workflows/quality.yml`
- `.github/workflows/build-and-push.yml`
- `.github/workflows/security-scans.yml`
- `.github/workflows/manifest-validation.yml`
- `infra/argocd/*`
- `infra/rollouts/*`

Why it matters:
- Shows how code moves from lint and tests to image publishing, manifest validation, and cluster reconciliation.
- Adds GitOps-native deployment definitions with Argo CD.
- Demonstrates progressive delivery with a canary rollout example for public edge workloads.

Commands:
```bash
npm run lint
npm run test
docker compose up --build -d
kubectl apply -f infra/argocd/project.yaml
kubectl apply -f infra/argocd/root-application.yaml
kubectl apply -f infra/rollouts/analysis-template.yaml
kubectl apply -f infra/rollouts/edge-service-rollout.yaml
```

### Phase 5: observability, security, load testing, and runbooks
Files created:
- `docker-compose.observability.yml`
- `observability/prometheus/prometheus.yml`
- `observability/grafana/*`
- `observability/loki/*`
- `observability/otel/*`
- `observability/tempo/*`
- `scripts/load-tests/checkout-flow.js`
- `scripts/backup/*`
- `docs/runbooks/*`
- `docs/known-limitations.md`
- `docs/architecture.md`
- `docs/edge-gateway.md`

Why it matters:
- Brings metrics, logs, traces, dashboards, and incident procedures into the repo.
- Extends observability to the edge so rate limits, JWT failures, and downstream errors are visible.
- Makes the project demo-ready for interviews focused on performance, reliability, and incident response.

Commands:
```bash
docker compose -f docker-compose.yml -f docker-compose.observability.yml up --build -d
k6 run scripts/load-tests/checkout-flow.js
```

## Local development

### Quick start
```bash
npm install
cp .env.example .env
docker compose up --build -d
node scripts/seed/dev-seed.mjs
```

Open:
- Frontend: `http://localhost:3000`
- Kong Gateway proxy: `http://localhost:8000`
- Kong admin API: `http://localhost:8001`
- Legacy edge service: `http://localhost:8080`
- RabbitMQ UI: `http://localhost:15672`

### Developer commands
```bash
make up
make smoke
make gateway-curl-tests
make sync-gateway-config
make mesh-render
make external-secrets-render
make keda-render
make opensearch-addon-render
make logs
make down
```

### Observability local stack
```bash
docker compose -f docker-compose.yml -f docker-compose.observability.yml up --build -d
```

Open:
- Prometheus: `http://localhost:9090`
- Grafana: `http://localhost:3001`
- Loki: `http://localhost:3100`
- Tempo: `http://localhost:3200`

## API edge layer
- Public API traffic enters through Kong on `/api/v1/*`.
- Versioning is URI-based so clients can pin to `/api/v1` while `/api/v2` can be introduced route-by-route later.
- Public auth and catalog routes are IP rate-limited, while cart and order routes are consumer rate-limited after JWT validation.
- Kong strips `x-internal-token` from public requests, adds `X-API-Version` and `X-Platform-Edge` headers, and emits request and response logs to stdout for collection by Promtail or Fluent Bit.
- Admin seed routes are protected at two layers today: JWT at Kong and `x-admin-key` in the service. In a fuller production evolution, role claims would replace the shared admin key.
- Use `make sync-gateway-config` after editing `infra/gateway/kong/kong.yml` so the Kustomize and Helm copies stay aligned.

### Traffic flow and edge security
1. Browser traffic reaches CloudFront or ingress, then forwards `/api/v1/*` to Kong.
2. Kong applies CORS, route selection, JWT validation, request transformation, and rate limiting.
3. Cleaned requests are forwarded to the target microservice over the cluster network.
4. Service responses come back through Kong with version and edge headers attached.
5. Kong access logs are exported to stdout and can be shipped into Loki beside application logs.

### Sample gateway behavior
Create a user and capture the token:
```bash
curl -s http://localhost:8000/api/v1/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"gateway-demo@example.com","password":"portfolio123","fullName":"Gateway Demo"}'
```

Read the public catalog:
```bash
curl -i http://localhost:8000/api/v1/products
```

Call a protected cart route:
```bash
curl -i http://localhost:8000/api/v1/cart \
  -H "Authorization: Bearer <jwt>"
```

See gateway rejection on a protected route without JWT:
```bash
curl -i http://localhost:8000/api/v1/orders
```

Seed admin products through the gateway:
```bash
curl -i http://localhost:8000/api/v1/admin/products/seed \
  -H "Authorization: Bearer <jwt>" \
  -H "x-admin-key: portfolio-admin-key" \
  -H "Content-Type: application/json" \
  -d '{}'
```

## Service mesh
- Istio secures service-to-service calls with `STRICT` mTLS inside `microservices-ecommerce`.
- Authorization policies use service-account identities so only approved workloads can reach `auth-service`, `product-service`, `cart-service`, and `order-service`.
- Virtual services add retries and timeouts only where requests are safe to replay.
- Destination rules apply connection pooling and outlier detection to reduce cascading failures.
- Kong stays at the edge while its internal service calls travel through the mesh.

Core commands:
```bash
istioctl install -f infra/service-mesh/istio/install/istio-operator.yaml -y
kubectl apply -k infra/service-mesh/istio
kubectl rollout restart deploy -n microservices-ecommerce
kubectl kustomize infra/service-mesh/istio
```

## Policy governance
- Kyverno provides admission-time and CI-time policy enforcement for the platform workloads, Kong gateway, and rollout manifests, while excluding system namespaces and selected demo data-plane resources.
- The governance pack blocks mutable `latest` tags, unapproved registries, missing probes, missing CPU and memory requests and limits, privileged containers, and containers that do not declare `runAsNonRoot: true`.
- Workloads must carry platform labels and ownership annotations so resource inventory and troubleshooting stay consistent.
- Sensitive environment variables such as `JWT_SECRET` and `INTERNAL_SERVICE_TOKEN` must come from `Secret` references instead of inline values.
- Demo stateful dependencies such as `postgres`, `redis`, and `rabbitmq` are intentionally excluded from the strictest workload policies to keep the portfolio stack lightweight and upstream-compatible.

Core commands:
```bash
helm repo add kyverno https://kyverno.github.io/kyverno/
helm repo update
helm install kyverno kyverno/kyverno -n kyverno --create-namespace -f infra/policy/kyverno/install/values.yaml
kubectl apply -k infra/policy/kyverno/policies
kubectl kustomize infra/policy/kyverno/policies
```

## External secret management
- Cluster environments no longer store application credentials as inline manifests under `infra/k8s/base`.
- External Secrets Operator reads from AWS Secrets Manager and materializes the runtime `platform-secrets` object inside `microservices-ecommerce`.
- The same secret contract is used by application workloads and demo platform dependencies such as PostgreSQL, Redis, and RabbitMQ.
- Docker Compose remains the local fallback path and reads secrets from `.env`, which is ignored by Git.

Core commands:
```bash
helm repo add external-secrets https://charts.external-secrets.io
helm repo update
helm upgrade --install external-secrets external-secrets/external-secrets -n external-secrets --create-namespace -f infra/secrets/external-secrets/install/values.yaml
kubectl apply -k infra/k8s/overlays/dev
kubectl get secretstore,externalsecret,secret -n microservices-ecommerce
```

Operational notes:
- Environment overlays patch the IAM role annotation on `platform-secret-reader` and the AWS Secrets Manager key paths for `dev`, `staging`, and `prod`.
- `dev` refreshes every `15m`; `staging` and `prod` refresh every `1h`.
- Helm defaults to the external secret model. Set `externalSecrets.enabled=false` only for clusters where the operator is unavailable.
- The detailed flow, naming conventions, rotation guidance, and Vault comparison are in `docs/secret-management.md`.

## Event-driven autoscaling
- KEDA now scales RabbitMQ consumers based on queue depth instead of CPU alone.
- `inventory-service` is split into an always-on API deployment plus a dedicated `inventory-worker` deployment for `order.created` events.
- `notification-service` can scale on its event backlog without changing the core business flow.

Core commands:
```bash
helm repo add kedacore https://kedacore.github.io/charts
helm repo update
helm upgrade --install keda kedacore/keda -n keda --create-namespace -f infra/autoscaling/keda/install/values.yaml
kubectl apply -k infra/autoscaling/keda
kubectl get scaledobject -n microservices-ecommerce
```

## Product search and media
- `product-service` can now switch between PostgreSQL search and OpenSearch search.
- The `product-search-v2` flag gates the OpenSearch path, which makes relevance and rollout testing safer.
- Product media can now be supplied as `mediaKey`, which is resolved against `MEDIA_CDN_BASE_URL` for an S3 plus CloudFront-aligned delivery model.
- The optional in-cluster OpenSearch starter lives under `infra/addons/opensearch`, while Terraform can provision a dedicated S3 plus CloudFront media path for staging and production.

Core commands:
```bash
docker compose --profile search up -d opensearch
kubectl apply -k infra/addons/opensearch
```

## Supply chain security
- Image publishing now generates SBOMs with Syft, scans pushed image digests with Grype, and signs images with keyless Cosign.
- The workflow keeps immutable digest references at the center of the trust chain instead of relying on mutable tags alone.

Relevant file:
- `.github/workflows/build-and-push.yml`

## Disaster recovery and platform maturity
- Velero starter values and a daily backup schedule are included under `infra/dr/velero`.
- Keycloak realm starter assets are included under `infra/identity/keycloak`.
- Chaos scripts for pod deletion and RabbitMQ outage simulation are included under `scripts/chaos`.
- Kubecost guidance and starter values are included under `infra/finops/kubecost`.
- Optional service mesh guidance remains documented in `docs/service-mesh.md`.

## Kubernetes deployment guide
1. Install External Secrets Operator:
   - `helm repo add external-secrets https://charts.external-secrets.io`
   - `helm upgrade --install external-secrets external-secrets/external-secrets -n external-secrets --create-namespace -f infra/secrets/external-secrets/install/values.yaml`
2. Build and publish images to your registry.
3. Update image references or adopt a GitOps image bump workflow.
4. Apply the desired overlay:
   - `kubectl apply -k infra/k8s/overlays/dev`
   - `kubectl apply -k infra/k8s/overlays/staging`
   - `kubectl apply -k infra/k8s/overlays/prod`
5. Verify:
   - `kubectl get pods -n microservices-ecommerce`
   - `kubectl get ingress -n microservices-ecommerce`
   - `kubectl get secretstore,externalsecret,secret -n microservices-ecommerce`
   - `kubectl top pods -n microservices-ecommerce`

## Terraform deployment guide
1. Copy the environment file you want to use:
   - `cp infra/terraform/environments/dev/terraform.tfvars.example infra/terraform/environments/dev/terraform.tfvars`
2. Adjust the GitHub repository, CIDRs, and scaling values.
3. Run:
```bash
terraform -chdir=infra/terraform init
terraform -chdir=infra/terraform plan -var-file=environments/dev/terraform.tfvars
terraform -chdir=infra/terraform apply -var-file=environments/dev/terraform.tfvars
```

## CI/CD explanation
- `quality.yml`: lint, unit tests, and compose-based smoke validation
- `build-and-push.yml`: builds each service image, pushes to Amazon ECR using GitHub OIDC, generates SBOMs, scans digests, and signs images
- `security-scans.yml`: Trivy filesystem and config scans plus Checkov for Terraform
- `manifest-validation.yml`: Kustomize render validation, Helm linting, client-side Kubernetes validation, and Kyverno policy checks

## GitOps flow
1. Code and manifest changes are committed to Git.
2. GitHub Actions validates code, containers, IaC, gateway configuration, and manifests.
3. Images are built and pushed to ECR.
4. Argo CD watches the repo and syncs environment overlays.
5. Argo Rollouts handles canary promotion for selected services.

## Observability stack
- Prometheus scrapes service metrics from `/metrics`
- Grafana provides pre-provisioned data sources and starter dashboards
- Loki and Promtail centralize application and gateway logs
- Istio exports Envoy request metrics and access logs for service-to-service traffic
- OpenTelemetry auto-instrumentation exports traces when `OTEL_EXPORTER_OTLP_ENDPOINT` is set
- Tempo stores distributed traces for order and async workflow debugging

## Security controls
- Non-root containers for application workloads
- External Secrets Operator with AWS Secrets Manager-aligned secret sourcing
- IRSA-ready service account pattern for namespace-scoped secret access
- Kubernetes secrets are still generated at runtime, so EKS secret encryption at rest should be enabled with KMS
- Kyverno policy-as-code governance for workload hygiene and admission control
- Syft SBOM generation, Grype image scanning, and Cosign keyless signing in the publish pipeline
- Kubernetes NetworkPolicies with default deny behavior
- RBAC resources for platform observability discovery
- Kong JWT validation, route-scoped rate limiting, CORS handling, request transformation, and request and response logging at the edge
- Istio `STRICT` mTLS and workload identity-based authorization for east-west calls
- Trivy and Checkov in CI for image and IaC scanning

## Scaling strategy
- HPA on frontend, Kong gateway, edge, auth, product, cart, order, and inventory workloads
- KEDA queue-length scaling for `inventory-worker` and `notification-service`
- Pod anti-affinity for critical services to reduce same-node concentration
- Resource requests and limits on all workloads
- PDBs on customer-facing and order-critical components

## Rollback strategy
- Argo Rollouts canary abort for public edge workloads
- Argo CD sync rollback to the last healthy Git revision
- Kubernetes `rollout undo` for emergency deployment recovery
- Backup-before-destructive-change guidance for databases

## Cost optimization notes
- `dev` Terraform is tuned for `ap-south-1` and public worker nodes to avoid NAT gateway cost.
- EKS is not free-tier friendly; use Docker Compose or local Kubernetes for day-to-day demos.
- Keep only lightweight managed resources in dev and reserve private-node EKS for staging or production simulations.
- Use ECR lifecycle rules and small node groups to limit image and compute cost.
- Keep OpenSearch, Velero, and Kubecost optional in development clusters unless a demo specifically needs them.

## Free-tier-conscious guidance for Indian developers
- Use Docker Compose locally for most portfolio demos.
- Use `ap-south-1` for latency relevance, but compare cost with `ap-southeast-1`.
- Run short-lived EKS environments only when recording demos or validating infra changes.
- Prefer one small staging-grade cluster plus local development instead of always-on multi-environment AWS spend.

## Additional docs
- [Architecture](docs/architecture.md)
- [API Edge Gateway](docs/edge-gateway.md)
- [Service Mesh](docs/service-mesh.md)
- [Policy Governance](docs/policy-governance.md)
- [Secret Management](docs/secret-management.md)
- [Event-Driven Autoscaling](docs/event-driven-autoscaling.md)
- [Search And Media](docs/search-and-media.md)
- [Feature Flags](docs/feature-flags.md)
- [Supply Chain Security](docs/supply-chain-security.md)
- [Identity With Keycloak](docs/identity-keycloak.md)
- [Disaster Recovery](docs/disaster-recovery.md)
- [Chaos Engineering](docs/chaos-engineering.md)
- [FinOps Guidance](docs/finops.md)
- [Incident Response Runbook](docs/runbooks/incident-response.md)
- [Backup And Restore Runbook](docs/runbooks/backup-and-restore.md)
- [Disaster Recovery Runbook](docs/runbooks/disaster-recovery.md)
- [Rollback Runbook](docs/runbooks/rollback.md)
- [Secret Rotation Runbook](docs/runbooks/secret-rotation.md)
- [Known Limitations And Future Enhancements](docs/known-limitations.md)
