-- Migration 002: Add type discriminator column to ambiguous_orders
-- Replaces reason-prefix matching with a first-class column.

-- 1. Create enum type
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'reconciliation_type') THEN
    CREATE TYPE reconciliation_type AS ENUM ('payment', 'refund');
  END IF;
END$$;

-- 2. Add column with a temporary default so backfill can run cleanly
ALTER TABLE ambiguous_orders
  ADD COLUMN IF NOT EXISTS type reconciliation_type NOT NULL DEFAULT 'payment';

-- 3. Backfill: rows whose reason starts with 'refund_' are type='refund'
UPDATE ambiguous_orders
   SET type = 'refund'
 WHERE reason LIKE 'refund_%';

-- 4. Drop the default — new rows must supply type explicitly
ALTER TABLE ambiguous_orders
  ALTER COLUMN type DROP DEFAULT;

-- 5. Index for efficient sweep queries partitioned by type
CREATE INDEX IF NOT EXISTS idx_ambiguous_orders_type_status
  ON ambiguous_orders (type, status)
  WHERE status = 'unresolved';
