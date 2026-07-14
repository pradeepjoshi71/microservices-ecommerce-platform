CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Sellers: one seller record per user per tenant
CREATE TABLE IF NOT EXISTS sellers (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  user_id        UUID        NOT NULL,
  business_name  TEXT        NOT NULL,
  business_email TEXT        NOT NULL,
  phone          TEXT,
  status         TEXT        NOT NULL DEFAULT 'pending',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_sellers_tenant_id ON sellers (tenant_id);
CREATE INDEX IF NOT EXISTS idx_sellers_user_id   ON sellers (user_id);
CREATE INDEX IF NOT EXISTS idx_sellers_status    ON sellers (tenant_id, status);
