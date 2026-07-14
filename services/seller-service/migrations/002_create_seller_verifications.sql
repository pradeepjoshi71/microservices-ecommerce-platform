-- KYC verification records for seller onboarding
-- State machine: pending -> approved | rejected -> pending (re-apply)
CREATE TABLE IF NOT EXISTS seller_verifications (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id    UUID        NOT NULL REFERENCES sellers (id) ON DELETE CASCADE,
  tenant_id    UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  status       TEXT        NOT NULL DEFAULT 'pending',
  notes        TEXT,
  submitted_at TIMESTAMPTZ,
  reviewed_at  TIMESTAMPTZ,
  reviewed_by  UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seller_verifications_seller_id  ON seller_verifications (seller_id);
CREATE INDEX IF NOT EXISTS idx_seller_verifications_tenant_id  ON seller_verifications (tenant_id);
CREATE INDEX IF NOT EXISTS idx_seller_verifications_status     ON seller_verifications (tenant_id, status);
