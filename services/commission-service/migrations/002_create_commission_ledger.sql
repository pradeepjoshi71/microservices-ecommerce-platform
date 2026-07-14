CREATE TABLE IF NOT EXISTS commission_ledger (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  seller_id         UUID        NOT NULL,
  order_id          UUID        NOT NULL,
  product_id        UUID        NOT NULL,
  gross_amount      NUMERIC(12,2) NOT NULL,
  commission_amount NUMERIC(12,2) NOT NULL,
  rate_applied      NUMERIC(8,4) NOT NULL,
  rule_id           UUID        REFERENCES commission_rules (id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commission_ledger_lookup ON commission_ledger (tenant_id, seller_id);
CREATE INDEX IF NOT EXISTS idx_commission_ledger_order ON commission_ledger (order_id);
