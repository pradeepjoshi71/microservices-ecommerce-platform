CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS wishlists (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  user_id     UUID        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS wishlist_items (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wishlist_id UUID        NOT NULL REFERENCES wishlists (id) ON DELETE CASCADE,
  product_id  UUID        NOT NULL,
  sku         TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wishlist_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_wishlists_user ON wishlists (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_items_ref ON wishlist_items (wishlist_id);
