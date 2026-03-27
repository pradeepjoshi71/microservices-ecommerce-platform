# Service Mesh

## Overview
This platform uses Istio in sidecar mode as the east-west service mesh. Kong remains the north-south API edge, while Istio secures and manages traffic between meshed workloads inside the `microservices-ecommerce` namespace.

The implementation is intentionally portfolio-feasible:
- Istio `minimal` profile for a smaller control-plane footprint
- Kong stays in place instead of replacing the existing edge design
- strict mTLS only for meshed workloads
- traffic policies focused on customer-facing services
- observability through standard Istio metrics and Envoy access logs

Key files:
- `infra/service-mesh/istio/install/istio-operator.yaml`
- `infra/service-mesh/istio/security/peer-authentication.yaml`
- `infra/service-mesh/istio/security/authorization-policies.yaml`
- `infra/service-mesh/istio/traffic/destination-rules.yaml`
- `infra/service-mesh/istio/traffic/virtual-services.yaml`
- `infra/service-mesh/istio/observability/telemetry.yaml`
- `observability/prometheus/istio-kubernetes-scrape-config.yaml`

## Why Istio here
Istio was chosen instead of Linkerd because this repo already demonstrates an enterprise-style API gateway and progressive delivery stack, and Istio gives richer first-class traffic policy features for:
- retries and per-try timeouts
- circuit breaking and outlier detection
- workload identity-based authorization
- ingress integration patterns without forcing a gateway replacement
- mature traffic telemetry for service-to-service paths

## Installation notes
1. Install Istio control plane with the repo’s operator config:
```bash
istioctl install -f infra/service-mesh/istio/install/istio-operator.yaml -y
```

2. Deploy or update the application manifests:
```bash
kubectl apply -k infra/k8s/overlays/dev
```

3. Apply the mesh policies:
```bash
kubectl apply -k infra/service-mesh/istio
```

4. Restart workloads so sidecars are injected into the namespace-labeled application pods:
```bash
kubectl rollout restart deploy -n microservices-ecommerce
kubectl rollout status deploy/kong-gateway -n microservices-ecommerce
```

5. Confirm the mesh is attached:
```bash
kubectl get pods -n microservices-ecommerce
kubectl get pod -n microservices-ecommerce -l app.kubernetes.io/name=order-service -o jsonpath='{.items[0].spec.containers[*].name}'
```

Expected result:
- microservice and Kong pods include `istio-proxy`
- `frontend`, `postgres`, `redis`, and `rabbitmq` stay outside the mesh by design

## Security model
- Namespace-level `PeerAuthentication` enforces `STRICT` mTLS for meshed workloads.
- Istio automatically issues workload certificates and presents service identities based on Kubernetes service accounts.
- `AuthorizationPolicy` objects allow only approved callers for:
  - `auth-service`
  - `product-service`
  - `cart-service`
  - `order-service`
- This means a valid app-level header alone is not enough. The caller must also present the expected Istio workload identity.

Example identities used in the policies:
- `cluster.local/ns/microservices-ecommerce/sa/kong-gateway`
- `cluster.local/ns/microservices-ecommerce/sa/order-service`
- `cluster.local/ns/microservices-ecommerce/sa/cart-service`

## Traffic policies

### Auth service
- `GET /auth/me`
  - timeout: `2s`
  - retries: `2`
  - use case: safe profile reads
- `POST /auth/signup` and `POST /auth/login`
  - timeout: `3s`
  - retries: disabled
  - use case: avoid duplicate writes or repeated auth attempts

### Product service
- `GET /products*`
  - timeout: `2s`
  - retries: `3`
  - use case: resilient catalog reads during transient pod or network failures
- `/products/admin/*`
  - timeout: `3s`
  - retries: disabled

### Cart service
- `GET /cart*`
  - timeout: `2s`
  - retries: `2`
- write routes under `/cart`
  - timeout: `3s`
  - retries: disabled

### Order service
- `GET /orders*`
  - timeout: `3s`
  - retries: `2`
- `POST /orders`
  - timeout: `5s`
  - retries: disabled to avoid duplicate order creation

### Circuit breaking
`DestinationRule` resources add:
- connection pool limits
- load-balancing strategy
- outlier detection
- ejection of unhealthy pods after repeated 5xx responses

This gives the platform faster failure under stress instead of long hangs and retry storms.

## Ingress integration notes
- Kong remains the public API gateway and handles JWT validation, rate limiting, CORS, and route management.
- Kong is inside the same namespace, so once injected it also gets an Istio sidecar.
- The result is:
  - north-south controls at Kong
  - east-west mTLS and traffic policy at Istio
- This is a realistic enterprise pattern when teams want to preserve an API gateway while adding a service mesh for internal traffic.
- If the platform later adopts an Istio ingress gateway, the Kong routes can either be migrated incrementally or Kong can stay as a specialized API management layer in front of the mesh.

## Traffic observability
- Istio standard metrics are exported to Prometheus.
- Envoy access logs are enabled through the Telemetry API.
- The repo includes `observability/prometheus/istio-kubernetes-scrape-config.yaml` as a starter scrape config for:
  - `istiod`
  - Envoy sidecar stats
- With `enablePrometheusMerge: true`, Istio can merge mesh metrics with application metrics for meshed pods.

Useful mesh checks:
```bash
istioctl proxy-status
istioctl x describe pod $(kubectl get pod -n microservices-ecommerce -l app.kubernetes.io/name=order-service -o jsonpath='{.items[0].metadata.name}') -n microservices-ecommerce
```

## Testing secure service-to-service traffic

### 1. Confirm that order-service reaches cart-service with workload identity
```bash
ORDER_POD=$(kubectl get pod -n microservices-ecommerce -l app.kubernetes.io/name=order-service -o jsonpath='{.items[0].metadata.name}')
kubectl exec -n microservices-ecommerce "$ORDER_POD" -c order-service -- \
  node -e "fetch('http://cart-service:4003/cart/internal/demo-user',{headers:{'x-internal-token':'internal-shared-token'}}).then(async (r)=>{console.log(r.status);console.log(await r.text())})"
```

Expected result:
- HTTP `200`
- request allowed because `order-service` is an approved principal for `cart-service`

### 2. Confirm that product-service is blocked from cart-service internal APIs
```bash
PRODUCT_POD=$(kubectl get pod -n microservices-ecommerce -l app.kubernetes.io/name=product-service -o jsonpath='{.items[0].metadata.name}')
kubectl exec -n microservices-ecommerce "$PRODUCT_POD" -c product-service -- \
  node -e "fetch('http://cart-service:4003/cart/internal/demo-user',{headers:{'x-internal-token':'internal-shared-token'}}).then(async (r)=>{console.log(r.status);console.log(await r.text())})"
```

Expected result:
- HTTP `403`
- request blocked by Istio authorization even though the app header is present

### 3. Inspect the client-side cluster config for mutual TLS
```bash
istioctl proxy-config cluster "$ORDER_POD" -n microservices-ecommerce --fqdn cart-service.microservices-ecommerce.svc.cluster.local
```

Expected result:
- cluster entry for `cart-service` shows Istio-managed TLS settings

### 4. Inspect mesh-level telemetry for secure traffic
Query Prometheus for mTLS traffic:
```bash
sum by (source_workload, destination_workload) (
  rate(istio_requests_total{reporter="destination",connection_security_policy="mutual_tls"}[5m])
)
```

## Failure-handling examples

### Transient catalog failures
If one `product-service` pod starts returning 5xx responses:
- Envoy retries safe `GET /products*` calls up to 3 times
- repeated 5xx errors trigger outlier detection
- the failing pod is ejected from the load-balancing pool for a cooling period

### Slow auth dependency
If `auth-service` becomes slow:
- `GET /auth/me` calls time out after `2s`
- callers fail fast instead of tying up threads and connections indefinitely

### Order creation under downstream instability
If `payment-service` or `inventory-service` slows down:
- `POST /orders` is capped with a `5s` timeout
- retries are intentionally disabled to reduce duplicate order risk
- operators can see timeout pressure in Istio metrics and Envoy access logs

### Compatibility edge fallback
The legacy `edge-service` remains allowed to call the protected services. This makes phased migration possible while Kong remains the preferred public edge.

## Reliability and security benefits
- mTLS encrypts east-west traffic without changing application code.
- Workload identities let the platform authorize `who` is calling, not just `what header` they send.
- Retries and timeouts improve recovery from transient failures.
- Circuit breaking prevents overloaded or broken pods from causing wider cascading failures.
- Envoy metrics and access logs make traffic behavior visible at the platform layer instead of relying only on application logs.

## Operational caveats
- PostgreSQL, Redis, RabbitMQ, and the frontend are intentionally left outside the mesh to keep the demo lightweight and avoid unnecessary sidecar overhead on stateful components.
- If you later move Prometheus into the mesh and keep `STRICT` mTLS, use Istio’s certificate-sharing pattern or Prometheus metric merging to avoid scrape failures.
- Mesh policies are not included in the base Kustomize deployment by default, so non-Istio local clusters continue to work.
