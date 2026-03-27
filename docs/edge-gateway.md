# API Edge Gateway

## Overview
The platform uses Kong Gateway as the primary public API edge. Kong runs in db-less mode so the same declarative configuration can be reused locally, in Kubernetes, and through Helm renders without introducing an extra control-plane dependency for this portfolio environment.

Key implementation files:
- `infra/gateway/kong/kong.yml`
- `infra/k8s/base/platform/kong-gateway.yaml`
- `infra/helm/microservices-ecommerce-platform/templates/gateway-kong.yaml`
- `docker-compose.yml`
- `scripts/sync-gateway-config.ps1`

## API versioning strategy
- Public APIs are exposed under `/api/v1`.
- Versioning is URI-based because it is simple for frontend clients, explicit in logs, and easy to route inside Kong.
- New versions should be introduced as parallel route groups such as `/api/v2/products` while existing clients continue using `/api/v1`.
- Kong adds `X-API-Version: v1` to requests and responses so downstream logs and smoke tests can confirm the version path in use.

## Route policies

### Auth
- `POST /api/v1/auth/signup`
  - Public route
  - IP-based rate limit: 20 requests per minute
  - CORS enabled
  - Request and response logging enabled
- `POST /api/v1/auth/login`
  - Public route
  - IP-based rate limit: 30 requests per minute
  - CORS enabled
  - Request and response logging enabled
- `GET /api/v1/auth/me`
  - JWT required at Kong
  - Consumer-based rate limit: 120 requests per minute
  - CORS enabled
  - Request and response logging enabled

### Products
- `GET /api/v1/products`
  - Public catalog route
  - IP-based rate limit: 200 requests per minute
  - CORS enabled
  - Request and response logging enabled
- `POST /api/v1/admin/products/*`
  - JWT required at Kong
  - Consumer-based rate limit: 20 requests per minute
  - Still requires `x-admin-key` in the service for the current starter implementation

### Cart
- `/api/v1/cart/*`
  - JWT required at Kong
  - Consumer-based rate limit: 60 requests per minute
  - `x-internal-token` stripped before the request reaches the service

### Orders
- `/api/v1/orders/*`
  - JWT required at Kong
  - Consumer-based rate limit: 30 requests per minute
  - `x-internal-token` stripped before the request reaches the service

## Logging and transformation behavior
- Kong writes request and response metadata to stdout using the `file-log` plugin path `/dev/stdout`.
- That log stream is intended to be scraped by Promtail or Fluent Bit and shipped into Loki.
- Kong removes `x-internal-token` so public callers cannot spoof internal-service trust.
- Kong adds these headers for downstream traceability:
  - `X-API-Version: v1`
  - `X-Platform-Edge: kong`

## Kubernetes deployment notes
- `kong-proxy` is the public ClusterIP Service fronted by ingress.
- `kong-admin` is left as an internal-only ClusterIP for operational access and should not be internet-exposed.
- The deployment includes:
  - readiness and liveness probes on the Kong status port
  - HPA for CPU-based scaling
  - pod anti-affinity to reduce same-node placement
  - PDB for safer node maintenance

Render commands:
```bash
make sync-gateway-config
kubectl kustomize infra/k8s/overlays/dev
kubectl apply -k infra/k8s/overlays/dev
helm template microservices-ecommerce-platform infra/helm/microservices-ecommerce-platform
```

## AWS WAF and CloudFront integration notes
A realistic AWS production path for this repo is:

```mermaid
flowchart LR
    User["Browser or Mobile App"] --> CF["CloudFront"]
    CF --> WAF["AWS WAF"]
    WAF --> ALB["ALB / Ingress"]
    ALB --> Kong["Kong Gateway"]
    Kong --> Services["Microservices on EKS"]
```

Recommended pattern:
- Put CloudFront in front of the platform for TLS termination, edge caching of static frontend assets, and global entry.
- Attach AWS WAF to the CloudFront distribution with AWS managed rules and rate-based rules for abusive IPs.
- Send only `/api/*` traffic to the ingress or ALB origin, and bypass caching for those paths.
- Forward the real client IP and correlation headers so Kong logs still represent the original caller.
- Keep `kong-admin` private and reachable only through an internal network path or SSM Session Manager workflow.
- Store WAF logs in S3 and CloudFront logs in S3 or CloudWatch, then correlate them with Kong and application logs in Grafana or Athena.

## Example curl tests
Sign up through the gateway:
```bash
curl -s http://localhost:8000/api/v1/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"edge-test@example.com","password":"portfolio123","fullName":"Edge Test"}'
```

Log in and extract a token:
```bash
curl -s http://localhost:8000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"edge-test@example.com","password":"portfolio123"}'
```

Fetch the catalog and inspect edge headers:
```bash
curl -i http://localhost:8000/api/v1/products
```

Call a protected route without a token and expect rejection:
```bash
curl -i http://localhost:8000/api/v1/cart
```

Call a protected route with a token:
```bash
curl -i http://localhost:8000/api/v1/orders \
  -H "Authorization: Bearer <jwt>"
```

Run the bundled local smoke helper:
```bash
powershell -ExecutionPolicy Bypass -File scripts/gateway-curl-tests.ps1
```
