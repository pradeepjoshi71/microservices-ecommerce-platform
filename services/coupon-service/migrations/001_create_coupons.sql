CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS coupons (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  code                TEXT        NOT NULL,
  description         TEXT,
  discount_type       TEXT        NOT NULL, -- 'percentage' | 'fixed_amount'
  discount_value      NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
  min_order_amount    NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  max_discount_amount NUMERIC(12,2), -- NULL means no limit
  usage_limit         INTEGER, -- NULL means unlimited
  usage_count         INTEGER     NOT NULL DEFAULT 0,
  valid_from          TIMESTAMPTZ,
  valid_until         TIMESTAMPTZ,
  status              TEXT        NOT NULL DEFAULT 'active', -- 'active' | 'inactive'
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS coupon_usages (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id   UUID        NOT NULL REFERENCES coupons (id) ON DELETE CASCADE,
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  user_id     UUID        NOT NULL,
  order_id    UUID,
  used_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_lookup ON coupons (tenant_id, code, status);
CREATE INDEX IF NOT EXISTS idx_coupon_usages_user ON coupon_usages (tenant_id, user_id);
