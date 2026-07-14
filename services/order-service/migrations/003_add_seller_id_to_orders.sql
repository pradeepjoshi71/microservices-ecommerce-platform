-- Add seller_id column and index to orders for seller-scoped query support
ALTER TABLE orders ADD COLUMN IF NOT EXISTS seller_id UUID;
CREATE INDEX IF NOT EXISTS idx_orders_seller_id       ON orders (seller_id);
CREATE INDEX IF NOT EXISTS idx_orders_tenant_seller   ON orders (tenant_id, seller_id);
