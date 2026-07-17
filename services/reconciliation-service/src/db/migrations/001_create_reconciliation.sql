CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS ambiguous_orders (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID        NOT NULL,
  tenant_id           UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  reason              TEXT        NOT NULL,
  status              TEXT        NOT NULL DEFAULT 'unresolved' CHECK (status IN ('unresolved', 'resolved', 'ignored')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resolution_attempts (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  ambiguous_order_id  UUID        NOT NULL REFERENCES ambiguous_orders (id) ON DELETE CASCADE,
  action_taken        TEXT        NOT NULL,
  status              TEXT        NOT NULL CHECK (status IN ('SUCCESS', 'FAILED', 'PENDING')),
  error_details       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
