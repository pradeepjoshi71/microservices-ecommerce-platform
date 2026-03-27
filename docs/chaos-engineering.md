# Chaos And Resilience Testing

## Overview
The platform now includes lightweight chaos support aimed at interview demos and safe staging validation.

Files:
- `scripts/chaos/delete-order-service-pod.ps1`
- `scripts/chaos/restart-rabbitmq.ps1`
- `scripts/load-tests/checkout-flow.js`

## Suggested scenarios
1. Delete an `order-service` pod during checkout load and confirm the deployment self-heals.
2. Restart RabbitMQ briefly and observe consumer recovery in `inventory-worker` and `notification-service`.
3. Run load plus chaos together and inspect Grafana, Loki, and Tempo for recovery signals.

## Commands
```powershell
powershell -ExecutionPolicy Bypass -File scripts/chaos/delete-order-service-pod.ps1
powershell -ExecutionPolicy Bypass -File scripts/chaos/restart-rabbitmq.ps1 -OutageSeconds 45
```

```bash
k6 run scripts/load-tests/checkout-flow.js
```

## Expected outcomes
- Rollout-managed services replace deleted pods automatically.
- KEDA-backed workers recover after RabbitMQ returns.
- Metrics show short-lived errors rather than prolonged failure.
