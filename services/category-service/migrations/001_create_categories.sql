CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Categories support adjacency-list hierarchy; parent_id NULL = root node
CREATE TABLE IF NOT EXISTS categories (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  name        TEXT        NOT NULL,
  slug        TEXT        NOT NULL,
  description TEXT,
  parent_id   UUID        REFERENCES categories (id) ON DELETE RESTRICT,
  sort_order  INTEGER     NOT NULL DEFAULT 0,
  status      TEXT        NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_categories_tenant_id  ON categories (tenant_id);
CREATE INDEX IF NOT EXISTS idx_categories_parent_id  ON categories (parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_tenant_parent ON categories (tenant_id, parent_id);
