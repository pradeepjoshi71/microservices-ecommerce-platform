import express from "express";
import {
  createPgPool,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatRule(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    sellerId: row.seller_id,
    productId: row.product_id,
    sku: row.sku,
    name: row.name,
    ruleType: row.rule_type,
    basePrice: Number(row.base_price),
    discountValue: Number(row.discount_value),
    minQuantity: row.min_quantity,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    status: row.status,
    priority: row.priority,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const priceRuleSchema = z.object({
  sellerId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  sku: z.string().min(1),
  name: z.string().min(1),
  ruleType: z.enum(["fixed", "percentage_discount", "bulk"]),
  basePrice: z.coerce.number().min(0),
  discountValue: z.coerce.number().min(0).default(0),
  minQuantity: z.coerce.number().int().min(1).default(1),
  validFrom: z.string().datetime().optional().nullable(),
  validUntil: z.string().datetime().optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active"),
  priority: z.coerce.number().int().default(0)
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /pricing/rules
 * List all pricing rules for the tenant.
 */
router.get("/rules", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM price_rules WHERE tenant_id = $1 ORDER BY priority DESC, created_at DESC`,
      [tenantId]
    );
    res.json({ rules: result.rows.map(formatRule) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch pricing rules" } });
  }
});

/**
 * GET /pricing/rules/:id
 * Retrieve single pricing rule.
 */
router.get("/rules/:id", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM price_rules WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Pricing rule not found" } });
      return;
    }

    res.json({ rule: formatRule(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch pricing rule" } });
  }
});

/**
 * POST /pricing/rules
 * Create new pricing rule (admin only).
 */
router.post("/rules", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = priceRuleSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO price_rules (
          tenant_id, seller_id, product_id, sku, name, rule_type, base_price,
          discount_value, min_quantity, valid_from, valid_until, status, priority
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING *
      `,
      [
        tenantId,
        payload.sellerId || null,
        payload.productId || null,
        payload.sku,
        payload.name,
        payload.ruleType,
        payload.basePrice,
        payload.discountValue,
        payload.minQuantity,
        payload.validFrom || null,
        payload.validUntil || null,
        payload.status,
        payload.priority
      ]
    );

    res.status(201).json({ rule: formatRule(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to create pricing rule" } });
  }
});

/**
 * PUT /pricing/rules/:id
 * Update pricing rule (admin only).
 */
router.put("/rules/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = priceRuleSchema.partial().parse(req.body);

    // Fetch existing
    const existing = await pool.query(
      `SELECT * FROM price_rules WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (existing.rowCount === 0) {
      res.status(404).json({ error: { message: "Pricing rule not found" } });
      return;
    }

    const current = existing.rows[0];

    const fields = [];
    const values = [];
    let idx = 1;

    const mapping = {
      sellerId: "seller_id",
      productId: "product_id",
      sku: "sku",
      name: "name",
      ruleType: "rule_type",
      basePrice: "base_price",
      discountValue: "discount_value",
      minQuantity: "min_quantity",
      validFrom: "valid_from",
      validUntil: "valid_until",
      status: "status",
      priority: "priority"
    };

    for (const [key, col] of Object.entries(mapping)) {
      if (payload[key] !== undefined) {
        fields.push(`${col} = $${idx++}`);
        values.push(payload[key]);
      }
    }

    if (fields.length === 0) {
      res.json({ rule: formatRule(current) });
      return;
    }

    fields.push("updated_at = NOW()");
    values.push(req.params.id, tenantId);

    const result = await pool.query(
      `UPDATE price_rules SET ${fields.join(", ")} WHERE id = $${idx++} AND tenant_id = $${idx++} RETURNING *`,
      values
    );

    res.json({ rule: formatRule(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to update pricing rule" } });
  }
});

/**
 * DELETE /pricing/rules/:id
 * Delete pricing rule (admin only).
 */
router.delete("/rules/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `DELETE FROM price_rules WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Pricing rule not found" } });
      return;
    }

    res.json({ message: "Pricing rule deleted successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to delete pricing rule" } });
  }
});

/**
 * POST /pricing/calculate
 * Calculate effective price for product/sku (internal service route).
 * Body: { productId, sku, quantity }
 */
router.post("/calculate", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const { sku, productId, quantity = 1 } = req.body;

  if (!sku) {
    res.status(400).json({ error: { message: "SKU is required" } });
    return;
  }

  try {
    // Select active rules matching tenant, SKU, min_quantity
    // Date filter: valid_from <= NOW (or NULL) AND valid_until >= NOW (or NULL)
    const result = await pool.query(
      `
        SELECT * FROM price_rules
        WHERE tenant_id = $1
          AND sku = $2
          AND status = 'active'
          AND min_quantity <= $3
          AND (valid_from IS NULL OR valid_from <= NOW())
          AND (valid_until IS NULL OR valid_until >= NOW())
        ORDER BY priority DESC, created_at DESC
      `,
      [tenantId, sku, quantity]
    );

    if (result.rowCount === 0) {
      // Default to 0 base price if no rule found
      res.json({
        sku,
        quantity,
        originalUnitPrice: 0,
        unitPrice: 0,
        totalAmount: 0,
        appliedRule: null
      });
      return;
    }

    // Apply highest priority rule
    const rule = result.rows[0];
    const originalPrice = Number(rule.base_price);
    let unitPrice = originalPrice;

    if (rule.rule_type === "percentage_discount") {
      const discount = (originalPrice * Number(rule.discount_value)) / 100;
      unitPrice = Math.max(0, originalPrice - discount);
    } else if (rule.rule_type === "bulk") {
      unitPrice = Number(rule.discount_value);
    } else if (rule.rule_type === "fixed") {
      unitPrice = originalPrice;
    }

    // Round to 2 decimals
    unitPrice = Math.round(unitPrice * 100) / 100;
    const totalAmount = Math.round(unitPrice * quantity * 100) / 100;

    res.json({
      sku,
      quantity,
      originalUnitPrice: originalPrice,
      unitPrice,
      totalAmount,
      appliedRule: {
        id: rule.id,
        name: rule.name,
        ruleType: rule.rule_type
      }
    });
  } catch (error) {
    res.status(500).json({ error: { message: "Price calculation failed" } });
  }
});

app.use("/pricing", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
  },
  onShutdown: async () => {
    await pool.end();
  }
});

export { app, pool };
