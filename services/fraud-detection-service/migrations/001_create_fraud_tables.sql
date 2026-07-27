CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Fraud Assessments Table
CREATE TABLE IF NOT EXISTS fraud_assessments (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           VARCHAR(255) NOT NULL,
  user_id             VARCHAR(255) NOT NULL,
  order_id            VARCHAR(255),
  risk_score          NUMERIC(5, 4) NOT NULL DEFAULT 0.0000, -- 0.0000 (safe) to 1.0000 (high risk)
  decision            VARCHAR(50)  NOT NULL DEFAULT 'ALLOW',  -- 'ALLOW', 'REVIEW', 'BLOCK'
  risk_factors        JSONB       NOT NULL DEFAULT '[]',
  metadata            JSONB       NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fraud Tenant Rules Table
CREATE TABLE IF NOT EXISTS fraud_rules (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           VARCHAR(255) NOT NULL,
  rule_name           VARCHAR(100) NOT NULL,
  condition_type      VARCHAR(100) NOT NULL, -- 'velocity', 'amount_threshold', 'ip_country', 'device_reuse'
  threshold           JSONB       NOT NULL,
  action              VARCHAR(50)  NOT NULL DEFAULT 'REVIEW',
  enabled             BOOLEAN     NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fraud_assessments_tenant_created ON fraud_assessments(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_assessments_tenant_user ON fraud_assessments(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_fraud_rules_tenant ON fraud_rules(tenant_id, enabled);
