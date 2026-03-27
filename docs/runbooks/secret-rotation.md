# Secret Rotation Runbook

## Scope
This runbook covers rotation of platform secrets managed through AWS Secrets Manager and synchronized into Kubernetes by External Secrets Operator.

## Preconditions
- External Secrets Operator is healthy in the `external-secrets` namespace.
- The target environment overlay is already applied.
- You have access to update AWS Secrets Manager values for the environment you are rotating.

## Rotation sequence
1. Identify the secret path you are rotating.
   - Shared application: `/microservices-ecommerce-platform/<env>/shared/application`
   - PostgreSQL: `/microservices-ecommerce-platform/<env>/platform/postgres`
   - RabbitMQ: `/microservices-ecommerce-platform/<env>/platform/rabbitmq`
   - Redis: `/microservices-ecommerce-platform/<env>/platform/redis`
2. Update the value in AWS Secrets Manager.
3. Record the version change and the intended cutover time.
4. Wait for the next `refreshInterval`, or force reconciliation:

```bash
kubectl annotate externalsecret platform-secrets \
  -n microservices-ecommerce \
  force-sync="$(date +%s)" \
  --overwrite
```

5. Confirm the generated secret updated:

```bash
kubectl describe externalsecret platform-secrets -n microservices-ecommerce
kubectl get secret platform-secrets -n microservices-ecommerce -o yaml
```

6. Restart affected workloads if the rotated secret is read only at startup:

```bash
kubectl rollout restart deploy/auth-service deploy/product-service deploy/cart-service \
  deploy/order-service deploy/inventory-service deploy/payment-service deploy/notification-service \
  -n microservices-ecommerce
```

7. Restart backing services when rotating their bootstrap credentials:

```bash
kubectl rollout restart deploy/redis deploy/rabbitmq -n microservices-ecommerce
kubectl rollout restart statefulset/postgres -n microservices-ecommerce
```

8. Run smoke checks through the gateway:

```bash
node scripts/smoke-tests/api-smoke.mjs
```

## Rollback
1. Restore the previous Secrets Manager version or value.
2. Force a fresh sync on `platform-secrets`.
3. Restart affected workloads.
4. Verify logins, catalog reads, cart writes, and order placement.

## Notes
- For Redis and RabbitMQ, rotate the password and the client URL together.
- For PostgreSQL in this demo stack, rotate the database user only after the user exists with the required grants.
- In a production AWS design, managed services plus native rotation workflows reduce the need for coordinated pod restarts.
