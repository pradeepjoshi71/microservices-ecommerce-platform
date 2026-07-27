CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS assistant_sessions (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   VARCHAR(255) NOT NULL,
  user_id     VARCHAR(255) NOT NULL,
  title       VARCHAR(255),
  metadata    JSONB       NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   VARCHAR(255) NOT NULL,
  session_id  UUID        NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
  role        VARCHAR(50) NOT NULL,
  content     TEXT        NOT NULL,
  metadata    JSONB       NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_sessions_user ON assistant_sessions(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_session ON assistant_messages(tenant_id, session_id, created_at);
