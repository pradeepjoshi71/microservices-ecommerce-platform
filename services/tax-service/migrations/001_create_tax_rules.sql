CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS tax_rules (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  name            TEXT        NOT NULL,
  country         TEXT        NOT NULL, -- 2 letter code e.g. 'IN', 'US'
  state           TEXT, -- Optional state
  category        TEXT, -- Optional product category
  rate            NUMERIC(8,4) NOT NULL DEFAULT 0.0000, -- e.g. 0.1800 = 18% tax
  rule_type       TEXT        NOT NULL DEFAULT 'exclusive', -- 'inclusive' | 'exclusive'
  status          TEXT        NOT NULL DEFAULT 'active', -- 'active' | 'inactive'
  priority        INTEGER     NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_rules_scope ON tax_rules (tenant_id, country, state, status);
CREATE INDEX IF NOT EXISTS idx_tax_rules_category ON tax_rules (category);
