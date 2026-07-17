# Release Gate Checklist

Use this checklist to verify deployment safety before, during, and after release cycles. All automated validation gates must pass before a release is promoted to production.

---

## 1. Pre-Deployment Validation Gates

These checks must be executed locally or in CI prior to deploying code or configuration changes.

- [ ] **Database Migration Static Check**
  - **Goal**: Validate that all SQL migration scripts are backward-compatible per ADR-018.
  - **Command**:
    ```bash
    node scripts/migrations/validate-compatibility.mjs
    ```
  - **Gates**:
    - Fails if `DROP TABLE`, `DROP COLUMN`, `RENAME COLUMN`, or incompatible `ALTER` is detected.
    - Fails if a `NOT NULL` column is added without a `DEFAULT` constraint.

- [ ] **Feature Flag Gate**
  - **Goal**: Ensure the required features are enabled or disabled correctly in Unleash prior to traffic routing.
  - **Command**:
    ```bash
    node scripts/deploy/validate-feature-flags.mjs <flag-name>=true/false
    ```
  - **Gates**:
    - Blocks deployment in production (`NODE_ENV=production`) if Unleash is unreachable.
    - Blocks deployment if the actual flag status does not match the target state.

---

## 2. In-Flight Routing & Progressive Delivery Gates

These gates govern progressive rollouts and traffic shifting to minimize user blast radius.

- [ ] **Canary Rollout Gate**
  - **Goal**: Safely shift traffic in increments of 10% → 50% → 100% with inline health checks.
  - **Command**:
    ```bash
    node scripts/deploy/canary-rollout.mjs <upstream-name>
    ```
  - **Gates**:
    - Executes a `/readyz` deep health check at each stage.
    - If the health check fails, the rollout halts and rolls back the canary weight to 0%.

---

## 3. Post-Deployment Verification Gates

These checks validate full platform end-to-end integration and readiness post-rollout.

- [ ] **Deep readiness check (`/readyz`)**
  - **Goal**: Validate that Postgres databases, Redis caches, and RabbitMQ message broker connections are healthy.
  - **Verification**: Ensure the readiness response returns:
    ```json
    {
      "status": "ready"
    }
    ```

- [ ] **Critical Path Smoke Testing**
  - **Goal**: Validate signup, login, product seeding, inventory allocation, cart additions, ordering, and event notification delivery.
  - **Command**:
    ```bash
    node scripts/smoke-tests/api-smoke.mjs
    ```
  - **Gates**:
    - Fails if any HTTP status code is non-2xx or if expected event routing is blocked.
