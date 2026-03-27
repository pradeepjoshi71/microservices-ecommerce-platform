# Incident Response Runbook

## Scope
This runbook covers the initial response for checkout failures, elevated error rates, degraded pods, and event-processing lag.

## Detection signals
- Grafana shows sustained 5xx growth on `edge-service` or `order-service`.
- Prometheus alerts on pod restarts, readiness failures, or HPA saturation.
- Loki shows repeated payment or RabbitMQ connectivity failures.
- k6 smoke/load tests start failing against `/api/orders`.

## First 15 minutes
1. Confirm blast radius: frontend-only, API gateway, or specific downstream service.
2. Check Argo CD sync health and the latest deployment or rollout event.
3. Inspect `kubectl get pods -n microservices-ecommerce` for restarts and pending pods.
4. Review `kubectl describe` for failed readiness, failed scheduling, or image pull issues.
5. Query Grafana and Loki with the active correlation ID from an affected request.
6. Pause any active Argo Rollout if canary metrics are degrading.

## Service triage order
1. `edge-service` for ingress-level errors and rate limiting regressions.
2. `auth-service` if login/signup or JWT validation fails.
3. `product-service` and `cart-service` for browse-to-cart failures.
4. `order-service`, `payment-service`, and `inventory-service` for checkout incidents.
5. `notification-service` and RabbitMQ for delayed async workflows.

## Common remediations
- Roll back the current rollout or Argo CD sync revision.
- Scale `edge-service`, `product-service`, or `order-service` replicas if saturation is the issue.
- Restart RabbitMQ or clear blocked queues if event consumers are unhealthy.
- Fail payment checks into the mock decline path instead of returning 500 errors.
- Toggle traffic back to the stable service during canary analysis failure.

## Escalation notes
- Preserve the failing commit SHA, active image tag, and rollback target.
- Save the incident timeline in the PR or release issue.
- Capture one affected correlation ID, one sample trace, and the exact user-visible symptom.
