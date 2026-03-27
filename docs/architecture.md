# Architecture

## Request flow
1. The browser loads `frontend` through ingress or CloudFront.
2. Frontend calls `/api/v1/*` on the same host.
3. Ingress routes `/api` traffic to `kong-gateway`.
4. Kong applies CORS, route matching, JWT validation, request transformation, and route-scoped rate limiting.
5. Kong forwards traffic through Istio sidecars to `auth-service`, `product-service`, `cart-service`, `order-service`, `inventory-service`, or `notification-service`.
6. Meshed workloads communicate over mutual TLS and identify each other by Kubernetes service account.
7. Core services persist data to PostgreSQL, use Redis for cache and rate-limit state, publish events to RabbitMQ, and optionally query OpenSearch for catalog search.

## Async event flow
1. `auth-service` emits `user.created`.
2. `order-service` emits `order.created` or `order.payment_failed`.
3. `inventory-service` consumes `order.created`, reserves stock, and emits `inventory.updated` or `inventory.insufficient`.
4. `notification-service` consumes user, order, and inventory events and simulates email or SMS delivery.

## Deployment flow
1. A Git commit triggers GitHub Actions.
2. Workflows lint, test, scan, and validate Kubernetes, Helm, Terraform, and gateway assets.
3. Images are built and pushed to ECR.
4. Argo CD detects manifest changes in Git and syncs the selected overlay.
5. Argo Rollouts can gradually shift traffic for canary-enabled workloads.

## Observability flow
1. Kong, Istio Envoy sidecars, and application services emit structured logs to stdout.
2. Application services expose Prometheus metrics and OpenTelemetry traces.
3. Istio sidecars publish request metrics, latency, response-code, and mTLS security-policy telemetry.
4. The OpenTelemetry Collector forwards traces to Tempo.
5. Prometheus scrapes service, sidecar, and collector metrics.
6. Loki and Promtail centralize edge, mesh, and application logs for correlation by service, route, and correlation ID.
7. Grafana visualizes metrics, logs, and traces from one place.

## Feature rollout flow
1. Product search uses a local fallback flag or Unleash-compatible remote evaluation.
2. `product-search-v2` enables the OpenSearch search path while PostgreSQL remains the safe fallback.
3. New behaviors can be enabled by environment, percentage rollout, or targeted context without a redeploy.

## Secret management flow
1. External Secrets Operator runs in its own namespace and watches the `microservices-ecommerce` namespace for `ExternalSecret` resources.
2. The namespaced `platform-secret-reader` service account uses IRSA to authenticate to AWS Secrets Manager.
3. The `aws-secretsmanager` `SecretStore` reads structured JSON payloads from environment-specific AWS secret paths.
4. The `platform-secrets` `ExternalSecret` composes those payloads into one Kubernetes secret consumed by workloads and demo platform services.
5. Docker Compose remains the local exception path and reads secrets from `.env` instead of AWS.

## Service mesh model
- Istio runs in sidecar mode for the `microservices-ecommerce` namespace.
- Kong remains the north-south entry point, while Istio manages east-west security and resiliency.
- Namespace-level `PeerAuthentication` enforces `STRICT` mTLS for meshed workloads.
- `AuthorizationPolicy` resources restrict which service accounts can reach `auth-service`, `product-service`, `cart-service`, and `order-service`.
- `VirtualService` and `DestinationRule` resources apply retries, timeouts, connection pools, and circuit breaking to customer-facing APIs.

## Edge policy model
- API versioning is URI-based with `/api/v1`.
- Public auth and catalog routes use IP-based rate limits.
- Cart, order, and profile routes use JWT validation plus consumer-based rate limits.
- Kong strips `x-internal-token` so external callers cannot inject internal trust headers.
- Kong adds `X-API-Version: v1` and `X-Platform-Edge: kong` to downstream traffic.

## AWS edge integration notes
- Recommended production path: CloudFront -> AWS WAF -> ALB or ingress -> Kong Gateway -> services.
- Use CloudFront for TLS, static asset caching, and path-based origin routing.
- Use AWS WAF managed rules and rate-based rules before traffic reaches the cluster.
- Keep the Kong admin API private and expose only the proxy path publicly.

## Mermaid diagram
```mermaid
flowchart LR
    Istiod["istiod"]
    User["Customer Browser"] --> CloudFront["CloudFront"]
    CloudFront --> WAF["AWS WAF"]
    WAF --> Ingress["Kubernetes Ingress / ALB"]
    Ingress --> Frontend["frontend"]
    Ingress --> Kong["kong-gateway + Envoy"]
    Frontend --> Kong

    Kong --> Auth["auth-service + Envoy"]
    Kong --> Product["product-service + Envoy"]
    Kong --> Cart["cart-service + Envoy"]
    Kong --> Order["order-service + Envoy"]
    Kong --> Inventory["inventory-service + Envoy"]
    Kong --> Notify["notification-service + Envoy"]
    Order --> Cart
    Cart --> Product

    Auth --> Postgres["PostgreSQL"]
    Product --> Postgres
    Order --> Postgres
    Inventory --> Postgres

    Product --> Redis["Redis"]
    Cart --> Redis
    Kong --> Redis
    Product --> Search["OpenSearch"]
    Product --> Flags["Unleash-Compatible Flags"]

    Order --> Payment["payment-service"]
    Auth --> Rabbit["RabbitMQ"]
    Order --> Rabbit
    Rabbit --> Inventory
    Rabbit --> Notify

    AWSSecrets["AWS Secrets Manager"] --> ESO["External Secrets Operator"]
    ESO --> K8sSecret["platform-secrets"]
    K8sSecret --> Auth
    K8sSecret --> Product
    K8sSecret --> Cart
    K8sSecret --> Order
    K8sSecret --> Inventory
    K8sSecret --> Rabbit
    K8sSecret --> Redis

    MediaBucket["S3 Product Media"] --> CDN["CloudFront CDN"]
    CDN --> Frontend
    Product --> CDN

    Istiod -. xDS and workload certs .-> Kong
    Istiod -. xDS and workload certs .-> Auth
    Istiod -. xDS and workload certs .-> Product
    Istiod -. xDS and workload certs .-> Cart
    Istiod -. xDS and workload certs .-> Order

    Kong --> OTel["OpenTelemetry Collector"]
    Auth --> OTel
    Product --> OTel
    Cart --> OTel
    Order --> OTel
    Inventory --> OTel
    Payment --> OTel
    Notify --> OTel

    OTel --> Tempo["Tempo"]
    Prom["Prometheus"] --> Kong
    Prom --> Auth
    Prom --> Product
    Prom --> Cart
    Prom --> Order
    Prom --> Inventory
    Prom --> Payment
    Prom --> Notify
    Loki["Loki"] --> Grafana["Grafana"]
    Prom --> Grafana
    Tempo --> Grafana
```

## Operational notes
- `kong-gateway`, `auth-service`, `product-service`, `order-service`, and `inventory-service` are the most critical customer-facing tier.
- `edge-service` remains in the repository for phased migration and compatibility testing, but the preferred north-south traffic path is now Kong.
- Istio adds mTLS, service identity, and failure-handling policies to the east-west path without requiring application code changes.
- External Secrets Operator removes static application credentials from Git, but synced values still land in Kubernetes `Secret` objects and should be protected with KMS-backed etcd encryption and tight RBAC.
- KEDA complements HPA by scaling async consumers from RabbitMQ backlog, which is a better signal for worker throughput than CPU alone.
- The current architecture keeps stateful dependencies inside Kubernetes for demo portability; managed AWS services are the preferred production evolution path.
- NetworkPolicies, HPA, and PDBs are included to reflect realistic platform guardrails rather than a bare deployment.
