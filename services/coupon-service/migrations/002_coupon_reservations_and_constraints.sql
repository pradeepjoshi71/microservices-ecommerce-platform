ALTER TABLE coupons ADD CONSTRAINT chk_usage_limit CHECK (usage_limit IS NULL OR usage_count <= usage_limit);

CREATE TABLE IF NOT EXISTS coupon_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NOT NULL REFERENCES coupons (id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active, redeemed, released
  expires_at TIMESTAMPTZ NOT NULL,
  tenant_id UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
