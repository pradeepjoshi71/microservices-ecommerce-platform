CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS loyalty_accounts (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  user_id     UUID        NOT NULL,
  points      INTEGER     NOT NULL DEFAULT 0 CHECK (points >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID        NOT NULL REFERENCES loyalty_accounts (id) ON DELETE CASCADE,
  tenant_id     UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  type          TEXT        NOT NULL, -- 'accrual' | 'redemption'
  points        INTEGER     NOT NULL,
  reference_id  TEXT, -- e.g. orderId
  description   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_lookup ON loyalty_accounts (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_txs ON loyalty_transactions (account_id);
