-- Add composite index for efficient seller-scoped product queries
CREATE INDEX IF NOT EXISTS idx_products_seller_id        ON products (seller_id);
CREATE INDEX IF NOT EXISTS idx_products_tenant_seller    ON products (tenant_id, seller_id);
