import { randomUUID } from "node:crypto";
import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createRedisConnection,
  createServiceApp,
  idempotencyMiddleware,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  requireInternalToken,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const redis = await createRedisConnection(config.REDIS_URL);
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
const idemMiddleware = idempotencyMiddleware(redis, config.SERVICE_NAME);
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatCoupon(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    code: row.code,
    description: row.description,
    discountType: row.discount_type,
    discountValue: Number(row.discount_value),
    minOrderAmount: Number(row.min_order_amount),
    maxDiscountAmount: row.max_discount_amount ? Number(row.max_discount_amount) : null,
    usageLimit: row.usage_limit,
    usageCount: row.usage_count,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const couponSchema = z.object({
  code: z.string().min(3).max(50).toUpperCase(),
  description: z.string().optional().nullable(),
  discountType: z.enum(["percentage", "fixed_amount"]),
  discountValue: z.coerce.number().min(0),
  minOrderAmount: z.coerce.number().min(0).default(0),
  maxDiscountAmount: z.coerce.number().min(0).optional().nullable(),
  usageLimit: z.coerce.number().int().min(1).optional().nullable(),
  validFrom: z.string().datetime().optional().nullable(),
  validUntil: z.string().datetime().optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active")
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /coupons
 * List all coupons for tenant.
 */
router.get("/", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM coupons WHERE tenant_id = $1 ORDER BY created_at DESC`,
      [tenantId]
    );
    res.json({ coupons: result.rows.map(formatCoupon) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch coupons" } });
  }
});

/**
 * GET /coupons/:id
 * Fetch single coupon.
 */
router.get("/:id", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM coupons WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Coupon not found" } });
      return;
    }

    res.json({ coupon: formatCoupon(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch coupon" } });
  }
});

/**
 * POST /coupons
 * Create a coupon (admin only).
 */
router.post("/", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = couponSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO coupons (
          tenant_id, code, description, discount_type, discount_value,
          min_order_amount, max_discount_amount, usage_limit, valid_from, valid_until, status
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING *
      `,
      [
        tenantId,
        payload.code,
        payload.description || null,
        payload.discountType,
        payload.discountValue,
        payload.minOrderAmount,
        payload.maxDiscountAmount || null,
        payload.usageLimit || null,
        payload.validFrom || null,
        payload.validUntil || null,
        payload.status
      ]
    );

    res.status(201).json({ coupon: formatCoupon(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    if (error.code === "23505") {
      res.status(409).json({ error: { message: "Coupon code already exists for this tenant" } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to create coupon" } });
  }
});

/**
 * PUT /coupons/:id
 * Update coupon (admin only).
 */
router.put("/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = couponSchema.partial().parse(req.body);

    const existing = await pool.query(
      `SELECT * FROM coupons WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (existing.rowCount === 0) {
      res.status(404).json({ error: { message: "Coupon not found" } });
      return;
    }

    const current = existing.rows[0];

    const fields = [];
    const values = [];
    let idx = 1;

    const mapping = {
      code: "code",
      description: "description",
      discountType: "discount_type",
      discountValue: "discount_value",
      minOrderAmount: "min_order_amount",
      maxDiscountAmount: "max_discount_amount",
      usageLimit: "usage_limit",
      validFrom: "valid_from",
      validUntil: "valid_until",
      status: "status"
    };

    for (const [key, col] of Object.entries(mapping)) {
      if (payload[key] !== undefined) {
        fields.push(`${col} = $${idx++}`);
        const val = key === "code" && payload[key] ? payload[key].toUpperCase() : payload[key];
        values.push(val);
      }
    }

    if (fields.length === 0) {
      res.json({ coupon: formatCoupon(current) });
      return;
    }

    fields.push("updated_at = NOW()");
    values.push(req.params.id, tenantId);

    const result = await pool.query(
      `UPDATE coupons SET ${fields.join(", ")} WHERE id = $${idx++} AND tenant_id = $${idx++} RETURNING *`,
      values
    );

    res.json({ coupon: formatCoupon(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    if (error.code === "23505") {
      res.status(409).json({ error: { message: "Coupon code already exists" } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to update coupon" } });
  }
});

/**
 * DELETE /coupons/:id
 * Delete coupon (admin only).
 */
router.delete("/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `DELETE FROM coupons WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Coupon not found" } });
      return;
    }

    res.json({ message: "Coupon deleted successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to delete coupon" } });
  }
});

// ─── Verification & Validation ──────────────────────────────────────────────

function checkCouponEligibility(coupon, orderAmount, now = new Date()) {
  if (coupon.status !== "active") {
    return { valid: false, error: "Coupon is inactive" };
  }

  if (coupon.valid_from && new Date(coupon.valid_from) > now) {
    return { valid: false, error: "Coupon valid date range has not started yet" };
  }

  if (coupon.valid_until && new Date(coupon.valid_until) < now) {
    return { valid: false, error: "Coupon has expired" };
  }

  if (coupon.usage_limit !== null && coupon.usage_count >= coupon.usage_limit) {
    return { valid: false, error: "Coupon usage limit has been reached" };
  }

  if (Number(orderAmount) < Number(coupon.min_order_amount)) {
    return {
      valid: false,
      error: `Minimum order amount of ${Number(coupon.min_order_amount)} is required`
    };
  }

  return { valid: true };
}

function calculateDiscount(coupon, orderAmount) {
  const amt = Number(orderAmount);
  let discount = 0;

  if (coupon.discount_type === "percentage") {
    discount = (amt * Number(coupon.discount_value)) / 100;
    if (coupon.max_discount_amount !== null) {
      discount = Math.min(discount, Number(coupon.max_discount_amount));
    }
  } else if (coupon.discount_type === "fixed_amount") {
    discount = Math.min(Number(coupon.discount_value), amt);
  }

  return Math.round(discount * 100) / 100;
}

/**
 * POST /coupons/validate
 * Validate coupon code. Gated behind authMiddleware and optionally Idempotency-Key.
 * Body: { code, orderAmount }
 */
router.post("/validate", authMiddleware, idemMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const { code, orderAmount } = req.body;

  if (!code || orderAmount === undefined) {
    res.status(400).json({ error: { message: "code and orderAmount are required" } });
    return;
  }

  try {
    const result = await pool.query(
      `SELECT * FROM coupons WHERE tenant_id = $1 AND code = $2`,
      [tenantId, code.toUpperCase()]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Coupon code not found" } });
      return;
    }

    const coupon = result.rows[0];
    const eligibility = checkCouponEligibility(coupon, orderAmount);

    if (!eligibility.valid) {
      res.status(400).json({ error: { message: eligibility.error } });
      return;
    }

    const discountAmount = calculateDiscount(coupon, orderAmount);

    res.json({
      valid: true,
      coupon: {
        id: coupon.id,
        code: coupon.code,
        discountType: coupon.discount_type,
        discountValue: Number(coupon.discount_value)
      },
      discountAmount,
      finalAmount: Math.max(0, Number(orderAmount) - discountAmount)
    });
  } catch (_error) {
    res.status(500).json({ error: { message: "Coupon validation failed" } });
  }
});

/**
 * POST /coupons/:id/redeem
 * Record coupon usage.
 * Body: { orderId, orderAmount }
 */
router.post("/:id/redeem", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const { orderId, orderAmount } = req.body;

  if (orderAmount === undefined) {
    res.status(400).json({ error: { message: "orderAmount is required" } });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Fetch and lock coupon row
    const result = await client.query(
      `SELECT * FROM coupons WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Coupon not found" } });
      await client.query("ROLLBACK");
      return;
    }

    const coupon = result.rows[0];
    const eligibility = checkCouponEligibility(coupon, orderAmount);

    if (!eligibility.valid) {
      res.status(400).json({ error: { message: eligibility.error } });
      await client.query("ROLLBACK");
      return;
    }

    const discountAmount = calculateDiscount(coupon, orderAmount);

    // Record usage
    await client.query(
      `
        INSERT INTO coupon_usages (coupon_id, tenant_id, user_id, order_id)
        VALUES ($1, $2, $3, $4)
      `,
      [coupon.id, tenantId, userId, orderId || null]
    );

    // Increment usage count
    await client.query(
      `UPDATE coupons SET usage_count = usage_count + 1, updated_at = NOW() WHERE id = $1`,
      [coupon.id]
    );

    await client.query("COMMIT");

    res.json({
      success: true,
      couponId: coupon.id,
      discountAmount,
      finalAmount: Math.max(0, Number(orderAmount) - discountAmount)
    });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: { message: "Coupon redemption failed" } });
  } finally {
    client.release();
  }
const reserveCouponSchema = z.object({
  code: z.string().min(3).toUpperCase(),
  userId: z.string().uuid(),
  expiresAt: z.string().datetime()
});

const couponActionSchema = z.object({
  reservationId: z.string().uuid(),
  orderId: z.string().uuid().optional()
});

router.post("/internal/coupons/reserve", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const client = await pool.connect();
  try {
    const payload = reserveCouponSchema.parse(req.body);
    await client.query("BEGIN");

    const couponResult = await client.query(
      `SELECT * FROM coupons WHERE code = $1 AND tenant_id = $2 FOR UPDATE`,
      [payload.code, tenantId]
    );

    if (couponResult.rowCount === 0) {
      throw new Error("Coupon not found");
    }

    const coupon = couponResult.rows[0];
    if (coupon.status !== "active") {
      throw new Error("Coupon is inactive");
    }

    const now = new Date();
    if (coupon.valid_from && new Date(coupon.valid_from) > now) {
      throw new Error("Coupon is not active yet");
    }
    if (coupon.valid_until && new Date(coupon.valid_until) < now) {
      throw new Error("Coupon has expired");
    }

    if (coupon.usage_limit !== null) {
      const activeRes = await client.query(
        `SELECT COUNT(*)::int as count FROM coupon_reservations
         WHERE coupon_id = $1 AND status = 'active' AND expires_at > NOW()`,
        [coupon.id]
      );
      const activeCount = activeRes.rows[0].count;
      if (coupon.usage_count + activeCount >= coupon.usage_limit) {
        throw new Error("Coupon usage limit reached");
      }
    }

    const reservationId = randomUUID();
    await client.query(
      `INSERT INTO coupon_reservations (id, coupon_id, user_id, status, expires_at, tenant_id)
       VALUES ($1, $2, $3, 'active', $4, $5)`,
      [reservationId, coupon.id, payload.userId, payload.expiresAt, tenantId]
    );

    await client.query("COMMIT");
    res.json({ reservationId, status: "active" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

router.post("/internal/coupons/apply", internalMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const payload = couponActionSchema.parse(req.body);
    await client.query("BEGIN");

    const resRows = await client.query(
      `SELECT * FROM coupon_reservations
       WHERE id = $1 AND status = 'active' AND expires_at > NOW() FOR UPDATE`,
      [payload.reservationId]
    );

    if (resRows.rowCount === 0) {
      throw new Error("Reservation not found, completed, or expired");
    }

    const reservation = resRows.rows[0];

    // Increment usage count (this triggers the DB check constraint if limit is exceeded!)
    const updateCoupon = await client.query(
      `UPDATE coupons
       SET usage_count = usage_count + 1, updated_at = NOW()
       WHERE id = $1
       RETURNING id, tenant_id`,
      [reservation.coupon_id]
    );

    if (updateCoupon.rowCount === 0) {
      throw new Error("Coupon not found");
    }

    await client.query(
      `INSERT INTO coupon_usages (coupon_id, tenant_id, user_id, order_id)
       VALUES ($1, $2, $3, $4)`,
      [reservation.coupon_id, reservation.tenant_id, reservation.user_id, payload.orderId || null]
    );

    await client.query(
      `UPDATE coupon_reservations
       SET status = 'redeemed'
       WHERE id = $1`,
      [payload.reservationId]
    );

    await client.query("COMMIT");
    res.json({ status: "applied" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

router.post("/internal/coupons/release", internalMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const payload = couponActionSchema.parse(req.body);
    await client.query("BEGIN");

    const resRows = await client.query(
      `SELECT id FROM coupon_reservations
       WHERE id = $1 AND status = 'active' FOR UPDATE`,
      [payload.reservationId]
    );

    if (resRows.rowCount === 0) {
      throw new Error("Active reservation not found");
    }

    await client.query(
      `UPDATE coupon_reservations
       SET status = 'released'
       WHERE id = $1`,
      [payload.reservationId]
    );

    await client.query("COMMIT");
    res.json({ status: "released" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

app.use("/coupons", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
  },
  onShutdown: async () => {
    await pool.end();
    await redis.disconnect();
  }
});

export { app, pool };
