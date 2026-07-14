CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS commission_rules (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  seller_id         UUID, -- optional, if null matches all sellers
  product_category  TEXT, -- optional, if null matches all categories
  rule_type         TEXT        NOT NULL DEFAULT 'percentage', -- 'percentage' | 'flat_fee' | 'tiered'
  rate              NUMERIC(8,4) NOT NULL DEFAULT 0.0000, -- fraction e.g. 0.1000 = 10% commission
  min_commission    NUMERIC(12,2),
  max_commission    NUMERIC(12,2),
  status            TEXT        NOT NULL DEFAULT 'active', -- 'active' | 'inactive'
  priority          INTEGER     NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commission_rules_match ON commission_rules (tenant_id, seller_id, status);
