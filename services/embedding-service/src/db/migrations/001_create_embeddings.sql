CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS product_embeddings (
  id          UUID               PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID               NOT NULL,
  tenant_id   UUID               NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  embedding   DOUBLE PRECISION[] NOT NULL,
  created_at  TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_product_embeddings_prod ON product_embeddings (product_id);
