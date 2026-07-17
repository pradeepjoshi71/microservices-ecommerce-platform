# Failure Recovery Procedure

This document provides step-by-step instructions for troubleshooting and resolving deployment failures using automated rollback tools and manual overrides.

---

## 1. Automated Rollback & Validation

When a deployment is detected as unhealthy during or immediately after rollout, the automated rollback workflow is triggered.

### 1.1 Automated Recovery Flow
1. **Smoke Test Failure**: Post-deployment smoke tests fail with a non-zero exit code.
2. **CI Trigger**: The GitHub Actions runner captures the failure and triggers the `Trigger automated rollback on failure` job.
3. **Restoration**: The runner executes the validation harness to initiate rollback:
   ```bash
   node scripts/smoke-tests/rollback-harness.mjs
   ```
4. **Result**: The active deployment is reverted to the prior stable replica set or Blue/Green container version.

---

## 2. Manual Rollback Procedures

If the automated recovery flow fails or a silent regression is detected later, follow these steps to manually restore service.

### 2.1 Reverting a Blue/Green Swap
If a Blue/Green release was completed but must be reverted to the alternate active stack:
1. Locate the Service name and target namespace.
2. Execute the swap script to point the Service selector labels back to the stable version:
   ```bash
   node scripts/deploy/blue-green-swap.mjs <service-name> [namespace]
   ```
   *Example*:
   ```bash
   node scripts/deploy/blue-green-swap.mjs auth-service production
   ```
3. Verify that active requests are now hitting the stable version by querying the Service endpoints.

### 2.2 Reverting a Canary Release
If a progressive canary release fails to stabilize or must be reverted to 100% stable:
1. Halt the progressive rollout process.
2. Revert the upstream weight configurations to 100% stable / 0% canary:
   ```bash
   node scripts/deploy/canary-rollout.mjs <upstream-name>
   ```
   *Note*: The script automatically detects target health and applies a 0% canary fallback upon error or manual cancellation.

---

## 3. Manual Override Paths

In critical scenarios where normal rollback pathways are blocked, use the following manual override procedures.

### 3.1 Direct Service Selector Patch
If the `blue-green-swap.mjs` script fails or cannot connect, manually patch the Kubernetes service spec:
```bash
kubectl patch service <service-name> -n <namespace> -p '{"spec":{"selector":{"version":"stable-version"}}}'
```
*Example*:
```bash
kubectl patch service auth-service -n production -p '{"spec":{"selector":{"version":"blue"}}}'
```

### 3.2 Deployment Rollout Undo
Directly revert the deployment resource to the previous revision in history:
1. View the rollout history:
   ```bash
   kubectl rollout history deployment/<service-name> -n <namespace>
   ```
2. Undo the rollout to revert to the last revision:
   ```bash
   kubectl rollout undo deployment/<service-name> -n <namespace>
   ```
3. Monitor status until all replicas are ready:
   ```bash
   kubectl rollout status deployment/<service-name> -n <namespace>
   ```
