# Rollback Runbook

## Deployment rollback options

### Argo Rollouts canary rollback
1. Open the Rollout for `edge-service`.
2. Abort the rollout when the analysis template fails.
3. Route 100% of traffic back to `edge-service-stable`.

### Argo CD rollback
1. Identify the last healthy Git revision in Argo CD history.
2. Sync that revision manually or revert the bad manifest change in Git.
3. Verify pod readiness and run the smoke test flow.

### Kubernetes emergency rollback
1. Run `kubectl rollout history deployment/<service> -n microservices-ecommerce`
2. Run `kubectl rollout undo deployment/<service> -n microservices-ecommerce`
3. Confirm `/healthz`, `/readyz`, and `/metrics` return normally.

## Data-aware rollback guidance
- Schema migrations in this starter repo are forward-only; avoid destructive migrations without a gated backup.
- If a release changes order or inventory data semantics, restore from backup into staging before production recovery.
- Prefer rolling back application images before restoring databases.
