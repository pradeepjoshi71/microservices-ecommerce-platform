# Secret Management

## Overview
The platform now uses External Secrets Operator to sync runtime credentials from AWS Secrets Manager into the `microservices-ecommerce` namespace. Application workloads still consume a Kubernetes secret named `platform-secrets`, but that secret is no longer authored in Git for cluster environments.

Key resources:
- `infra/secrets/external-secrets/install/values.yaml`: Helm values for installing External Secrets Operator.
- `infra/k8s/base/platform/external-secrets.yaml`: namespaced `ServiceAccount`, `SecretStore`, and `ExternalSecret`.
- `infra/secrets/external-secrets/aws/iam-policy.json`: least-privilege IAM policy starter for Secrets Manager access.
- `infra/secrets/external-secrets/aws/secrets-manager-example-payloads.json`: sample AWS secret payloads and naming conventions.

## Request and sync flow
1. The External Secrets Operator control plane runs in the `external-secrets` namespace.
2. The namespaced `platform-secret-reader` service account in `microservices-ecommerce` is annotated with an IAM role by the environment overlay.
3. The `aws-secretsmanager` `SecretStore` uses JWT-based service account auth to read from AWS Secrets Manager.
4. The `platform-secrets` `ExternalSecret` extracts JSON payloads from four AWS secrets and materializes a Kubernetes `Secret` named `platform-secrets`.
5. Workloads mount or reference the generated secret through `secretKeyRef`, while Redis, RabbitMQ, and PostgreSQL also consume the same managed credentials.

## Secret naming conventions
Recommended AWS Secrets Manager paths:

| Secret path | Purpose | Expected keys |
| --- | --- | --- |
| `/microservices-ecommerce-platform/<env>/shared/application` | Shared application credentials | `JWT_SECRET`, `INTERNAL_SERVICE_TOKEN`, `PRODUCT_ADMIN_KEY`, `UNLEASH_API_TOKEN` |
| `/microservices-ecommerce-platform/<env>/platform/postgres` | PostgreSQL bootstrap and service connection strings | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `AUTH_DATABASE_URL`, `PRODUCT_DATABASE_URL`, `ORDER_DATABASE_URL`, `INVENTORY_DATABASE_URL` |
| `/microservices-ecommerce-platform/<env>/platform/rabbitmq` | RabbitMQ bootstrap credentials and URL | `RABBITMQ_DEFAULT_USER`, `RABBITMQ_DEFAULT_PASS`, `RABBITMQ_URL` |
| `/microservices-ecommerce-platform/<env>/platform/redis` | Redis password and client URL | `REDIS_PASSWORD`, `REDIS_URL` |

The repo uses `dev`, `staging`, and `prod` path segments so environment overlays can change only remote references instead of duplicating whole manifests.

## Installation and deployment
Install External Secrets Operator:

```bash
helm repo add external-secrets https://charts.external-secrets.io
helm repo update
helm upgrade --install external-secrets external-secrets/external-secrets \
  -n external-secrets \
  --create-namespace \
  -f infra/secrets/external-secrets/install/values.yaml
```

Apply the platform secret resources and workload overlay:

```bash
kubectl apply -k infra/k8s/overlays/dev
kubectl get secretstore,externalsecret,secret -n microservices-ecommerce
kubectl describe externalsecret platform-secrets -n microservices-ecommerce
```

If you deploy with Helm instead of Kustomize, the chart renders the same pattern by default:

```bash
helm upgrade --install microservices-ecommerce-platform infra/helm/microservices-ecommerce-platform
```

Fallback Helm mode for clusters without External Secrets Operator:

```bash
helm upgrade --install microservices-ecommerce-platform infra/helm/microservices-ecommerce-platform \
  --set externalSecrets.enabled=false
```

## Rotation and operational handling
- Rotate values in AWS Secrets Manager first. External Secrets Operator will refresh the generated Kubernetes secret on the next `refreshInterval`.
- `dev` uses a `15m` refresh interval to keep demos responsive. `staging` and `prod` use `1h` to reduce provider calls and noisy churn.
- For urgent rotation, force a refresh by updating the `ExternalSecret` annotation or deleting the generated `platform-secrets` object so ESO recreates it.
- Because the demo stack runs PostgreSQL, Redis, and RabbitMQ inside Kubernetes, credential rotation can require a coordinated restart of the backing service and the consumers. Managed services such as Amazon RDS, Amazon MQ, and ElastiCache provide a smoother production rotation story.
- Keep connection strings and bootstrap credentials in the same AWS secret payload only when the blast radius is acceptable. For stricter separation, split application URLs from platform bootstrap credentials into distinct `ExternalSecret` targets.

See the operational runbook in `docs/runbooks/secret-rotation.md` for a step-by-step rotation process.

## Local development fallback
Docker Compose stays intentionally simple and does not depend on AWS Secrets Manager or the operator. Local development uses `.env` values, which are ignored by Git:

```bash
cp .env.example .env
docker compose up --build -d
```

Compose now expects:
- `REDIS_PASSWORD` and `REDIS_URL`
- `RABBITMQ_DEFAULT_USER`, `RABBITMQ_DEFAULT_PASS`, and `RABBITMQ_URL`
- `JWT_SECRET`, `INTERNAL_SERVICE_TOKEN`, `PRODUCT_ADMIN_KEY`, and optionally `UNLEASH_API_TOKEN`

This keeps the local path portfolio-feasible while making the cluster path production-representative.

## Production security notes
- Use IRSA for the `platform-secret-reader` service account instead of static AWS access keys.
- Restrict the IAM role to the `/microservices-ecommerce-platform/<env>/` prefix and the specific KMS key used by Secrets Manager.
- Enable EKS secret encryption at rest with AWS KMS because External Secrets Operator still materializes native Kubernetes `Secret` objects in etcd.
- Restrict `get/list/watch` access to Kubernetes secrets through RBAC and avoid broad namespace-admin access for application teams.
- Prefer Secrets Manager resource policies and CloudTrail logging for access auditing.
- Use customer-managed KMS keys for sensitive environments and production break-glass workflows.

## External Secrets Operator versus HashiCorp Vault
Use External Secrets Operator with AWS Secrets Manager when:
- AWS is the primary platform and IAM plus IRSA are already part of the cluster baseline.
- The team wants a managed control plane for secret storage, versioning, encryption, and rotation metadata.
- The main need is syncing static or rotated credentials into Kubernetes workloads with low operational overhead.

Use Vault when:
- You need dynamic database credentials, short-lived leases, PKI issuance, transit encryption, or broader multi-cloud portability.
- The platform team can absorb the extra operational complexity of running or managing Vault.
- Secret brokering must extend beyond Kubernetes and AWS-native services in a consistent way.

For this portfolio project, External Secrets Operator plus AWS Secrets Manager is the better default because it demonstrates an enterprise AWS pattern without introducing another large control plane. The main tradeoff is that synced values still exist as Kubernetes secrets after reconciliation, while Vault can avoid some of that exposure with dynamic and brokered access models.

## CI validation notes
- `kubectl kustomize` continues to render the environment overlays, including the `SecretStore` and `ExternalSecret`.
- GitHub Actions filters `external-secrets.io/*` resources out of offline `kubectl apply --dry-run=client` validation because generic kubectl validation cannot fully resolve custom resources without CRDs or a live cluster.
- Helm output is validated the same way: render everything, then client-validate the built-in Kubernetes objects.
- Kyverno still verifies that workloads consume sensitive values through secret references instead of hardcoding them.

## Troubleshooting
- `SecretStore not ready`: confirm the `platform-secret-reader` service account has the correct `eks.amazonaws.com/role-arn` annotation in the active overlay.
- `AccessDeniedException` from AWS: verify the IAM role trusts the EKS OIDC provider and includes the policy in `infra/secrets/external-secrets/aws/iam-policy.json`.
- `ExternalSecret synced but apps fail auth`: inspect the generated `platform-secrets` object and compare the JSON keys in AWS Secrets Manager with the expected names in `infra/secrets/external-secrets/aws/secrets-manager-example-payloads.json`.
- Redis readiness failures after rotation: confirm `REDIS_PASSWORD` and `REDIS_URL` were rotated together so the server and clients share the same password.
- PostgreSQL probe failures after username rotation: verify the backing database user exists and the StatefulSet restarted after the new bootstrap credentials were synced.
