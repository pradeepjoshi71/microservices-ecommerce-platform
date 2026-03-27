# FinOps And Kubecost Guidance

## Overview
Kubecost is optional for this repo, but the platform now includes a starter values file so cost visibility can be added without redesigning the stack.

Files:
- `infra/finops/kubecost/install-values.yaml`

## Install
```bash
helm repo add kubecost https://kubecost.github.io/cost-analyzer/
helm repo update
helm upgrade --install kubecost kubecost/cost-analyzer -n kubecost --create-namespace -f infra/finops/kubecost/install-values.yaml
```

## FinOps practices for this platform
- Keep OpenSearch, KEDA, Velero, and Kubecost optional in dev clusters.
- Use smaller node groups in `dev` and reserve media delivery plus add-ons for staging or demo windows.
- Monitor idle replicas on `inventory-worker`, `notification-service`, and gateway layers.
- Use ECR lifecycle policies, CloudFront cache hits, and S3 lifecycle rules to reduce storage and transfer cost.
