-- Add seller_id column and index to inventory for seller-scoped query support
ALTER TABLE inventory ADD COLUMN IF NOT EXISTS seller_id UUID;
CREATE INDEX IF NOT EXISTS idx_inventory_seller_id      ON inventory (seller_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tenant_seller  ON inventory (tenant_id, seller_id);
