CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS prompt_templates (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          VARCHAR(255) NOT NULL,
  name               VARCHAR(255) NOT NULL,
  description        TEXT,
  active_version_id  UUID,
  version            INTEGER     NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS prompt_versions (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       VARCHAR(255) NOT NULL,
  template_id     UUID        NOT NULL REFERENCES prompt_templates(id) ON DELETE CASCADE,
  version_number  INTEGER     NOT NULL,
  content         TEXT        NOT NULL,
  input_variables JSONB       NOT NULL DEFAULT '[]',
  metadata        JSONB       NOT NULL DEFAULT '{}',
  is_active       BOOLEAN     NOT NULL DEFAULT false,
  created_by      VARCHAR(255),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, template_id, version_number)
);

ALTER TABLE prompt_templates
  ADD CONSTRAINT fk_active_version
  FOREIGN KEY (active_version_id)
  REFERENCES prompt_versions(id)
  ON DELETE SET NULL
  DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX IF NOT EXISTS idx_prompt_templates_tenant ON prompt_templates(tenant_id);
CREATE INDEX IF NOT EXISTS idx_prompt_versions_template ON prompt_versions(tenant_id, template_id);
