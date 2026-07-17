-- Returns status type
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'return_status') THEN
    CREATE TYPE return_status AS ENUM (
      'REQUESTED',
      'APPROVED',
      'PROCESSING',
      'COMPLETED',
      'REJECTED'
    );
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS return_requests (
  id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               UUID          NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  order_id                UUID          NOT NULL,
  order_seller_group_id   UUID,
  customer_id             UUID          NOT NULL,
  reason                  TEXT          NOT NULL,
  status                  return_status NOT NULL DEFAULT 'REQUESTED',
  refund_amount           NUMERIC(12,2),
  currency                TEXT          NOT NULL DEFAULT 'INR',
  payment_reference       TEXT,
  idempotency_key         TEXT          UNIQUE,
  created_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_return_requests_tenant_order
  ON return_requests (tenant_id, order_id);

CREATE INDEX IF NOT EXISTS idx_return_requests_status
  ON return_requests (status);

CREATE INDEX IF NOT EXISTS idx_return_requests_customer
  ON return_requests (tenant_id, customer_id);
