CREATE TABLE IF NOT EXISTS loyalty_holds (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID        NOT NULL REFERENCES loyalty_accounts (id) ON DELETE CASCADE,
  points      INTEGER     NOT NULL CHECK (points > 0),
  status      TEXT        NOT NULL CHECK (status IN ('HELD', 'DEBITED', 'RELEASED')),
  reference   TEXT,
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
