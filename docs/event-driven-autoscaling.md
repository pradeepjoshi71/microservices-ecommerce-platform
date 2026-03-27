# Event-Driven Autoscaling

## Overview
The platform now supports KEDA-based autoscaling for RabbitMQ-backed consumers.

Files:
- `infra/autoscaling/keda/install/values.yaml`
- `infra/autoscaling/keda/scaled-objects.yaml`
- `infra/k8s/base/apps/inventory-worker.yaml`
- `services/inventory-service/src/config.js`
- `services/inventory-service/src/server.js`

## Design
- `inventory-service` now runs in `api` mode for synchronous stock checks used by `order-service`.
- `inventory-worker` runs the same container image in `worker` mode and consumes `order.created`.
- `notification-service` continues to consume events directly and can scale on queue depth.
- KEDA uses RabbitMQ queue length to scale consumer deployments faster than CPU-based HPA alone.

## Why it matters
- Queue depth is a better signal than CPU for bursty async work.
- Splitting API and worker responsibilities avoids tying HTTP availability to backlog pressure.
- This pattern is common in production systems that mix request-response and event-driven workloads.

## Install and apply
```bash
helm repo add kedacore https://kedacore.github.io/charts
helm repo update
helm upgrade --install keda kedacore/keda -n keda --create-namespace -f infra/autoscaling/keda/install/values.yaml
kubectl apply -k infra/autoscaling/keda
kubectl get scaledobject -n microservices-ecommerce
```

## Validation
1. Produce order traffic so `order.created` events accumulate.
2. Run:

```bash
kubectl get deploy inventory-worker notification-service -n microservices-ecommerce -w
kubectl describe scaledobject inventory-worker-rabbitmq -n microservices-ecommerce
```

Expected result:
- `inventory-worker` scales between 1 and 8 replicas based on `inventory-service.orders`.
- `notification-service` scales between 1 and 6 replicas based on `notification-service.events`.
