CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS wallets (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  user_id     UUID        NOT NULL,
  balance     NUMERIC(18,6) NOT NULL DEFAULT 0.000000 CHECK (balance >= 0.000000),
  currency    TEXT        NOT NULL DEFAULT 'USD',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id   UUID        NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  type        TEXT        NOT NULL, -- 'credit' | 'debit'
  amount      NUMERIC(18,6) NOT NULL,
  reference   TEXT, -- e.g. order_id
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallets_lookup ON wallets (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_wallet_txs ON wallet_transactions (wallet_id);
