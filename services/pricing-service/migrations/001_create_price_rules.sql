CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS price_rules (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  seller_id       UUID,
  product_id      UUID,
  sku             TEXT        NOT NULL,
  name            TEXT        NOT NULL,
  rule_type       TEXT        NOT NULL, -- 'fixed' | 'percentage_discount' | 'bulk'
  base_price      NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  discount_value  NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
  min_quantity    INTEGER     NOT NULL DEFAULT 1,
  valid_from      TIMESTAMPTZ,
  valid_until     TIMESTAMPTZ,
  status          TEXT        NOT NULL DEFAULT 'active', -- 'active' | 'inactive'
  priority        INTEGER     NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_price_rules_tenant_sku ON price_rules (tenant_id, sku);
CREATE INDEX IF NOT EXISTS idx_price_rules_product_id ON price_rules (product_id);
CREATE INDEX IF NOT EXISTS idx_price_rules_valid_dates ON price_rules (valid_from, valid_until) 
  WHERE status = 'active';
