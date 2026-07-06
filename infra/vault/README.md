# Vault Secret Management Infrastructure

This directory contains the self-hosted HashiCorp Vault configuration for the Microservices E-Commerce Platform (MSEP).

> [!IMPORTANT]
> **Self-Hosted OSS Vault Assumption**: This setup assumes a self-hosted open-source (OSS) Vault running inside the Kubernetes cluster (e.g., using the manifests in [infra/k8s/base/vault/](file:///c:/Users/pj719/OneDrive/Desktop/microservices-ecommerce-platform/infra/k8s/base/vault/)). If a managed HashiCorp Cloud Platform (HCP) Vault is used instead, update `VAULT_ADDR` and configure the K8s auth method parameters to point to the external HCP cluster address and VPC peer routing.

---

## Secrets Path Structure

We use a Key-Value v2 secrets engine mounted at the `secret/` path. Secrets are organized hierarchically:

```
secret/data/msep/<service>/<env>/<key>
```

For example:
* `secret/data/msep/auth-service/staging/database-url`
* `secret/data/msep/auth-service/prod/jwt-private-key`

---

## Policies

Each microservice is granted strict read-only permissions to its own path under `secret/data/msep/<service>/*`. Sibling services cannot read or list secrets belonging to other services.

Policies are located in [infra/vault/policies/](file:///c:/Users/pj719/OneDrive/Desktop/microservices-ecommerce-platform/infra/vault/policies/).

### How to Add a New Service's Policy

To add secret support for a new service (e.g., `shipping-service`):

1. **Create Policy**: Add a new policy file `infra/vault/policies/shipping-service.hcl` containing:
   ```hcl
   path "secret/data/msep/shipping-service/*" {
     capabilities = ["read"]
   }
   ```
2. **Update Setup Script**: Add `"shipping-service"` to the `SERVICES` array inside [k8s-auth-setup.sh](file:///c:/Users/pj719/OneDrive/Desktop/microservices-ecommerce-platform/infra/vault/k8s-auth-setup.sh).
3. **Apply Changes**: Run `./k8s-auth-setup.sh` to load the new policy and bind the corresponding Kubernetes ServiceAccount in the cluster.

---

## Local Development (Docker Compose)

Vault is included as a service in local development behind the `secrets` profile.

* **Start standard stack (No Vault)**:
  ```bash
  docker-compose up -d
  ```
* **Start stack with Vault**:
  ```bash
  docker-compose --profile secrets up -d
  ```

Vault is accessible locally at `http://localhost:8200` using the local development root token: `msep-vault-root-token`.
