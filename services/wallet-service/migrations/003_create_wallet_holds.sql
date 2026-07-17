CREATE TABLE IF NOT EXISTS wallet_holds (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id   UUID          NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
  amount      NUMERIC(18,6) NOT NULL CHECK (amount > 0.000000),
  status      TEXT          NOT NULL CHECK (status IN ('HELD', 'DEBITED', 'RELEASED')),
  reference   TEXT,
  tenant_id   UUID          NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  expires_at  TIMESTAMPTZ   NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
