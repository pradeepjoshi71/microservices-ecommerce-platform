# Deployment Runbook & Recovery Procedures

This runbook outlines the deployment strategies, validation gates, and recovery/rollback procedures for the microservices ecommerce platform.

---

## 1. Pre-Deployment Checks

Before triggering any deployment, you must run the feature-flag and migration compatibility validation gates.

### 1.1 Feature Flag Verification
Verify that required feature flags are set to their target states. Run the following command:
```bash
node scripts/deploy/validate-feature-flags.mjs <flag-name>=true/false
```
*Note*: In production (`NODE_ENV=production`), this command will block the deployment pipeline if Unleash is unreachable or if a flag is misconfigured.

### 1.2 Database Migration Compatibility
Verify that all new SQL migrations are backward-compatible. This check prevents locks and service outages for active users.
```bash
node scripts/migrations/validate-compatibility.mjs
```
The script blocks any commit containing destructive SQL commands, such as:
- `DROP TABLE`
- `DROP COLUMN`
- `RENAME COLUMN`
- Adding a `NOT NULL` column without a `DEFAULT` constraint.

---

## 2. Deployment Strategies

### 2.1 Blue/Green Deployments
We use Blue/Green routing for zero-downtime microservice deployments.

1. Deploy the new target deployment (e.g. `auth-service-green` if active is `blue`).
2. Run post-deploy smoke tests against the target pods directly.
3. Switch traffic using the swap tool:
   ```bash
   node scripts/deploy/blue-green-swap.mjs auth-service <namespace>
   ```
4. This script swaps the Service selector labels, redirecting active traffic seamlessly.

### 2.2 Canary Releases
Canary releases are routed through Kong gateway weighted upstream targets.

Canary configuration in `infra/gateway/kong/kong.yml`:
```yaml
upstreams:
  - name: auth-upstream
    targets:
      - target: auth-service:4001
        weight: 90
      - target: auth-service-canary:4001
        weight: 10
```
To adjust canary weight, update the `weight` values in `kong.yml` and sync configuration:
```powershell
./scripts/sync-gateway-config.ps1
```

---

## 3. Post-Deployment Verification

Post-deploy verification consists of deep health checks and critical-path API smoke tests.

### 3.1 Deep Readiness Health Checks
Each microservice exposes a deep readiness check at `/readyz`. It verifies:
- Database connectivity latency.
- Redis caching layer connectivity.
- RabbitMQ event broker connectivity.

### 3.2 Smoke Tests Execution
Run the critical-path automated API smoke tests:
```bash
node scripts/smoke-tests/api-smoke.mjs
```
If any check fails, the test suite exits with code `1`, causing the CI/CD pipeline to halt.

---

## 4. Recovery & Rollback Procedures

### 4.1 Automated CI/CD Rollback
If the smoke test step in the GitHub Quality workflow fails:
1. The CI pipeline triggers an automated rollback step.
2. The pipeline executes:
   ```bash
   kubectl rollout undo deployment/<service-name>
   ```
3. Deployment event annotations are pushed to Grafana to mark the rollback action.

### 4.2 Manual Rollback Execution
If manual intervention is required, perform the following recovery actions:

#### Step 1: Undo Kubernetes Deployment
To revert a microservice immediately to its prior stable replica set:
```bash
kubectl rollout undo deployment/auth-service -n production
```

#### Step 2: Swap Blue/Green Service Selector
If a Blue/Green swap was completed and issues were discovered post-swap, revert the Service selector:
```bash
node scripts/deploy/blue-green-swap.mjs auth-service production
```

#### Step 3: Annotate Grafana
Log the manual rollback event in Grafana to preserve timeline auditability:
```bash
node scripts/deploy/annotate-grafana.mjs auth-service v1.0.0 rolled_back
```
