CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- User profiles: extended metadata per user, scoped to a tenant
CREATE TABLE IF NOT EXISTS user_profiles (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NOT NULL,
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  display_name TEXT       NOT NULL DEFAULT '',
  avatar_url  TEXT,
  bio         TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_tenant_id ON user_profiles (tenant_id);
CREATE INDEX IF NOT EXISTS idx_user_profiles_user_id   ON user_profiles (user_id);

-- Address book: multiple addresses per user per tenant
CREATE TABLE IF NOT EXISTS addresses (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID        NOT NULL,
  tenant_id    UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  label        TEXT        NOT NULL DEFAULT 'home',
  line1        TEXT        NOT NULL,
  line2        TEXT,
  city         TEXT        NOT NULL,
  state        TEXT        NOT NULL,
  postal_code  TEXT        NOT NULL,
  country      TEXT        NOT NULL DEFAULT 'IN',
  is_default   BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_addresses_user_tenant ON addresses (user_id, tenant_id);
