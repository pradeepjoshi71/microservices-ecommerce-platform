CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS product_co_occurrences (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      UUID        NOT NULL,
  co_product_id   UUID        NOT NULL,
  tenant_id       UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  count           INTEGER     NOT NULL DEFAULT 0,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, product_id, co_product_id)
);

CREATE INDEX IF NOT EXISTS idx_co_occurrences_lookup ON product_co_occurrences (tenant_id, product_id);
