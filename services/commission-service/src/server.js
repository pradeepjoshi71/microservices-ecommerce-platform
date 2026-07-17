import express from "express";
import {
  createPgPool,
  createServiceApp,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { startCommissionConsumer } from "./consumers/index.js";

await initializeTelemetry(config.SERVICE_NAME);
let rabbitMq;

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
    productCategory: row.product_category,
    ruleType: row.rule_type,
    rate: Number(row.rate),
    minCommission: row.min_commission ? Number(row.min_commission) : null,
    maxCommission: row.max_commission ? Number(row.max_commission) : null,
    status: row.status,
    priority: row.priority,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function formatLedger(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    sellerId: row.seller_id,
    orderId: row.order_id,
    productId: row.product_id,
    grossAmount: Number(row.gross_amount),
    commissionAmount: Number(row.commission_amount),
    rateApplied: Number(row.rate_applied),
    ruleId: row.rule_id,
    reversalFor: row.reversal_for || null,
    createdAt: row.created_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const commissionRuleSchema = z.object({
  sellerId: z.string().uuid().optional().nullable(),
  productCategory: z.string().optional().nullable(),
  ruleType: z.enum(["percentage", "flat_fee", "tiered"]).default("percentage"),
  rate: z.coerce.number().min(0).max(1), // e.g. 0.1000 = 10%
  minCommission: z.coerce.number().min(0).optional().nullable(),
  maxCommission: z.coerce.number().min(0).optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active"),
  priority: z.coerce.number().int().default(0)
});

const ledgerInsertSchema = z.object({
  sellerId: z.string().uuid(),
  orderId: z.string().uuid(),
  productId: z.string().uuid(),
  grossAmount: z.coerce.number().min(0),
  commissionAmount: z.coerce.number().min(0),
  rateApplied: z.coerce.number().min(0),
  ruleId: z.string().uuid().optional().nullable()
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /commissions/rules
 * List all commission rules.
 */
router.get("/rules", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM commission_rules WHERE tenant_id = $1 ORDER BY priority DESC, created_at DESC`,
      [tenantId]
    );
    res.json({ rules: result.rows.map(formatRule) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch commission rules" } });
  }
});

/**
 * GET /commissions/rules/:id
 * Fetch single rule.
 */
router.get("/rules/:id", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM commission_rules WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Commission rule not found" } });
      return;
    }

    res.json({ rule: formatRule(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch commission rule" } });
  }
});

/**
 * POST /commissions/rules
 * Create new commission rule (admin only).
 */
router.post("/rules", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = commissionRuleSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO commission_rules (
          tenant_id, seller_id, product_category, rule_type, rate,
          min_commission, max_commission, status, priority
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `,
      [
        tenantId,
        payload.sellerId || null,
        payload.productCategory || null,
        payload.ruleType,
        payload.rate,
        payload.minCommission || null,
        payload.maxCommission || null,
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
    res.status(500).json({ error: { message: "Unable to create commission rule" } });
  }
});

/**
 * PUT /commissions/rules/:id
 * Update commission rule (admin only).
 */
router.put("/rules/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = commissionRuleSchema.partial().parse(req.body);

    const existing = await pool.query(
      `SELECT * FROM commission_rules WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (existing.rowCount === 0) {
      res.status(404).json({ error: { message: "Commission rule not found" } });
      return;
    }

    const current = existing.rows[0];

    const fields = [];
    const values = [];
    let idx = 1;

    const mapping = {
      sellerId: "seller_id",
      productCategory: "product_category",
      ruleType: "rule_type",
      rate: "rate",
      minCommission: "min_commission",
      maxCommission: "max_commission",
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
      `UPDATE commission_rules SET ${fields.join(", ")} WHERE id = $${idx++} AND tenant_id = $${idx++} RETURNING *`,
      values
    );

    res.json({ rule: formatRule(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to update commission rule" } });
  }
});

/**
 * DELETE /commissions/rules/:id
 * Delete commission rule (admin only).
 */
router.delete("/rules/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `DELETE FROM commission_rules WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Commission rule not found" } });
      return;
    }

    res.json({ message: "Commission rule deleted successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to delete commission rule" } });
  }
});

/**
 * POST /commissions/calculate
 * Calculate commission for order item (internal service route).
 * Body: { sellerId, productCategory, grossAmount }
 */
router.post("/calculate", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const { sellerId, productCategory, grossAmount } = req.body;

  if (!sellerId || grossAmount === undefined) {
    res.status(400).json({ error: { message: "sellerId and grossAmount are required" } });
    return;
  }

  try {
    // Select active rules matching tenant
    const result = await pool.query(
      `
        SELECT * FROM commission_rules
        WHERE tenant_id = $1
          AND status = 'active'
      `,
      [tenantId]
    );

    if (result.rowCount === 0) {
      res.json({
        grossAmount: Number(grossAmount),
        commissionAmount: 0,
        rateApplied: 0,
        ruleId: null
      });
      return;
    }

    // Rank rules:
    // 1. priority DESC
    // 2. sellerId exact match (non-null before null) DESC
    // 3. productCategory exact match (non-null before null) DESC
    const rules = result.rows;
    rules.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;

      const aSellerMatch = Boolean(a.seller_id && sellerId && a.seller_id === sellerId);
      const bSellerMatch = Boolean(b.seller_id && sellerId && b.seller_id === sellerId);
      if (bSellerMatch !== aSellerMatch) return bSellerMatch ? 1 : -1;

      const aCatMatch = Boolean(a.product_category && productCategory && a.product_category.toLowerCase() === productCategory.toLowerCase());
      const bCatMatch = Boolean(b.product_category && productCategory && b.product_category.toLowerCase() === productCategory.toLowerCase());
      if (bCatMatch !== aCatMatch) return bCatMatch ? 1 : -1;

      // Fallbacks
      const aSellerNull = a.seller_id === null;
      const bSellerNull = b.seller_id === null;
      if (bSellerNull !== aSellerNull) return bSellerNull ? 1 : -1;

      const aCatNull = a.product_category === null;
      const bCatNull = b.product_category === null;
      if (bCatNull !== aCatNull) return bCatNull ? 1 : -1;

      return new Date(b.created_at) - new Date(a.created_at);
    });

    const rule = rules[0];
    const gross = Number(grossAmount);
    let commission = 0;
    let rate = 0;

    if (rule.rule_type === "percentage") {
      rate = Number(rule.rate);
      commission = gross * rate;

      if (rule.min_commission !== null) {
        commission = Math.max(commission, Number(rule.min_commission));
      }
      if (rule.max_commission !== null) {
        commission = Math.min(commission, Number(rule.max_commission));
      }
    }

    commission = Math.round(commission * 100) / 100;

    res.json({
      grossAmount: gross,
      commissionAmount: commission,
      rateApplied: rate,
      ruleId: rule.id
    });
  } catch (error) {
    res.status(500).json({ error: { message: "Commission calculation failed" } });
  }
});

/**
 * POST /commissions/ledger
 * Record commission in ledger (internal service route).
 */
router.post("/ledger", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = ledgerInsertSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO commission_ledger (
          tenant_id, seller_id, order_id, product_id, gross_amount, commission_amount, rate_applied, rule_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *
      `,
      [
        tenantId,
        payload.sellerId,
        payload.orderId,
        payload.productId,
        payload.grossAmount,
        payload.commissionAmount,
        payload.rateApplied,
        payload.ruleId || null
      ]
    );

    res.status(201).json({ ledger: formatLedger(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to log commission in ledger" } });
  }
});

/**
 * POST /commissions/ledger/reversal
 * Append a commission reversal ledger entry on refund completion.
 * The original entry is never modified; a new negative-amount row is inserted.
 * Requires internal service token.
 */
router.post("/ledger/reversal", requireInternalToken(config.INTERNAL_SERVICE_TOKEN), async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const { orderId, sellerId } = req.body;

  if (!orderId) {
    res.status(400).json({ error: { message: "orderId is required" } });
    return;
  }

  try {
    // Find the original commission ledger entry
    const original = await pool.query(
      `SELECT * FROM commission_ledger
       WHERE order_id = $1 AND tenant_id = $2
         AND (reversal_for IS NULL)
       ORDER BY created_at DESC
       LIMIT 1`,
      [orderId, tenantId]
    );

    if (original.rowCount === 0) {
      res.status(404).json({ error: { message: "No commission ledger entry found for this order" } });
      return;
    }

    const orig = original.rows[0];

    // Guard: don't create duplicate reversal
    const existingReversal = await pool.query(
      `SELECT id FROM commission_ledger WHERE reversal_for = $1`,
      [orig.id]
    );
    if (existingReversal.rowCount > 0) {
      res.json({ ledger: formatLedger({ ...orig, id: existingReversal.rows[0].id }), alreadyReversed: true });
      return;
    }

    // Insert reversal row with negative commission amount
    const reversal = await pool.query(
      `INSERT INTO commission_ledger
         (tenant_id, seller_id, order_id, product_id, gross_amount,
          commission_amount, rate_applied, rule_id, reversal_for)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        tenantId,
        orig.seller_id,
        orig.order_id,
        orig.product_id,
        Number(orig.gross_amount),
        -Number(orig.commission_amount),  // negative = reversal
        0,                                 // rate not applicable on reversal
        orig.rule_id || null,
        orig.id                            // points to original row
      ]
    );

    res.status(201).json({ ledger: formatLedger(reversal.rows[0]) });
  } catch (error) {
    res.status(500).json({ error: { message: "Unable to record commission reversal" } });
  }
});

app.use("/commissions", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    rabbitMq = await startCommissionConsumer(pool, app.locals.logger);
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});

export { app, pool };
