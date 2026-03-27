# Policy Governance

## Overview
This platform uses Kyverno for Kubernetes policy-as-code governance. The goal is to keep the governance layer practical for a solo portfolio project while still demonstrating the kinds of controls a platform team would enforce in a real cluster.

The governance pack focuses on deployable application workloads, the Kong gateway, and rollout resources:
- immutable image usage
- approved registries
- required probes
- required CPU and memory requests and limits
- required workload labels and ownership annotations
- non-root execution
- privileged container prevention
- blocking hardcoded sensitive environment variable values

System namespaces such as `kyverno`, `kube-system`, and `istio-system` are excluded, and stateful demo dependencies such as `postgres`, `redis`, and `rabbitmq` are also exempted from the strictest workload policies so the portfolio remains lightweight and compatible with upstream demo images.

## Why Kyverno
Kyverno is a good fit here because:
- policies are native Kubernetes YAML
- developers can review policy intent without learning Rego
- the CLI can validate manifests in CI before cluster admission
- the same rules can run in both GitHub Actions and the cluster admission path

## Installation
This repo includes a lightweight Kyverno Helm values file:
- `infra/policy/kyverno/install/values.yaml`

Install commands:
```bash
helm repo add kyverno https://kyverno.github.io/kyverno/
helm repo update
helm install kyverno kyverno/kyverno \
  --namespace kyverno \
  --create-namespace \
  -f infra/policy/kyverno/install/values.yaml
```

Apply the policy pack:
```bash
kubectl apply -k infra/policy/kyverno/policies
```

## Policy bundle

### Image governance
File:
- `infra/policy/kyverno/policies/image-governance.yaml`

Enforces:
- no `:latest` tags
- only approved registries or image namespaces:
  - `ghcr.io/portfolio-dev/microservices-ecommerce-platform/*`
  - `kong:*`
  - `postgres:*`
  - `redis:*`
  - `rabbitmq:*`

### Workload baseline
File:
- `infra/policy/kyverno/policies/workload-baseline.yaml`

Enforces:
- required `app.kubernetes.io/name`
- required `app.kubernetes.io/part-of`
- required annotations:
  - `platform.microservices-ecommerce.io/owner`
  - `platform.microservices-ecommerce.io/compliance-tier`
- required CPU and memory requests and limits
- required readiness and liveness probes
- `runAsNonRoot: true`
- no privileged containers

### Sensitive environment variable governance
File:
- `infra/policy/kyverno/policies/sensitive-env-values.yaml`

Enforces:
- platform-sensitive variables such as `JWT_SECRET`, `INTERNAL_SERVICE_TOKEN`, and database URLs cannot be provided with inline `value`
- those values must come from `Secret` references instead of being hardcoded into workload manifests

## Example resources

Compliant example:
- `infra/policy/kyverno/examples/compliant/compliant-workload.yaml`

Non-compliant examples:
- `infra/policy/kyverno/examples/non-compliant/latest-tag.yaml`
- `infra/policy/kyverno/examples/non-compliant/missing-runtime-controls.yaml`
- `infra/policy/kyverno/examples/non-compliant/hardcoded-sensitive-env.yaml`

Test commands:
```bash
kyverno apply infra/policy/kyverno/policies \
  --resource infra/policy/kyverno/examples/compliant/compliant-workload.yaml
```

```bash
kyverno apply infra/policy/kyverno/policies \
  --resource infra/policy/kyverno/examples/non-compliant/latest-tag.yaml
```

## CI validation notes
The repo’s manifest validation workflow should validate both platform manifests and policy behavior:

1. Render the Kubernetes overlays and Helm chart.
2. Run `kyverno apply` against the rendered workload manifests.
3. Confirm the compliant example passes.
4. Confirm the non-compliant examples fail.

Recommended CI commands:
```bash
kyverno apply infra/policy/kyverno/policies --resource infra/k8s/base/apps
kyverno apply infra/policy/kyverno/policies --resource infra/k8s/base/platform/kong-gateway.yaml
kyverno apply infra/policy/kyverno/policies --resource infra/rollouts/edge-service-rollout.yaml
kyverno apply infra/policy/kyverno/policies --resource infra/policy/kyverno/examples/compliant/compliant-workload.yaml
```

## Troubleshooting policy violations

### Image rejected
Common causes:
- image tag is `latest`
- image comes from Docker Hub or another unapproved registry

Fix:
- use a pinned tag such as `v0.1.0`
- publish the image to the approved GHCR namespace
- if a new shared registry is required, update the allowlist in `image-governance.yaml`

### Missing resources or probes
Common causes:
- a new container was added without `resources`
- only one of `readinessProbe` or `livenessProbe` was defined

Fix:
- add both probes
- add CPU and memory requests and limits for every container

### Non-root violation
Common causes:
- `securityContext.runAsNonRoot` missing
- a copied manifest forgot the container security block

Fix:
- add `runAsNonRoot: true`
- keep `allowPrivilegeEscalation: false` and drop Linux capabilities where possible

### Hardcoded secret violation
Common causes:
- `JWT_SECRET`, token, key, or DB URL added with `env.value`

Fix:
- move the value to a Kubernetes `Secret`
- reference it with `valueFrom.secretKeyRef`

### Policy needs a deliberate exception
For a solo project, keep exceptions rare and explicit:
- prefer tightening the manifest to comply
- if an exception is required, scope it narrowly by namespace, label, or workload name
- document the reason in the policy file and repo docs
