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
    name: row.name,
    country: row.country,
    state: row.state,
    category: row.category,
    rate: Number(row.rate),
    ruleType: row.rule_type,
    status: row.status,
    priority: row.priority,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const taxRuleSchema = z.object({
  name: z.string().min(1),
  country: z.string().length(2),
  state: z.string().optional().nullable(),
  category: z.string().optional().nullable(),
  rate: z.coerce.number().min(0).max(1), // fraction e.g. 0.1800 for 18%
  ruleType: z.enum(["inclusive", "exclusive"]).default("exclusive"),
  status: z.enum(["active", "inactive"]).default("active"),
  priority: z.coerce.number().int().default(0)
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /tax/rules
 * List all tax rules.
 */
router.get("/rules", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM tax_rules WHERE tenant_id = $1 ORDER BY priority DESC, created_at DESC`,
      [tenantId]
    );
    res.json({ rules: result.rows.map(formatRule) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch tax rules" } });
  }
});

/**
 * GET /tax/rules/:id
 * Retrieve single rule.
 */
router.get("/rules/:id", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT * FROM tax_rules WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Tax rule not found" } });
      return;
    }

    res.json({ rule: formatRule(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch tax rule" } });
  }
});

/**
 * POST /tax/rules
 * Create new tax rule (admin only).
 */
router.post("/rules", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = taxRuleSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO tax_rules (tenant_id, name, country, state, category, rate, rule_type, status, priority)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `,
      [
        tenantId,
        payload.name,
        payload.country.toUpperCase(),
        payload.state || null,
        payload.category || null,
        payload.rate,
        payload.ruleType,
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
    res.status(500).json({ error: { message: "Unable to create tax rule" } });
  }
});

/**
 * PUT /tax/rules/:id
 * Update tax rule (admin only).
 */
router.put("/rules/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = taxRuleSchema.partial().parse(req.body);

    const existing = await pool.query(
      `SELECT * FROM tax_rules WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (existing.rowCount === 0) {
      res.status(404).json({ error: { message: "Tax rule not found" } });
      return;
    }

    const current = existing.rows[0];

    const fields = [];
    const values = [];
    let idx = 1;

    const mapping = {
      name: "name",
      country: "country",
      state: "state",
      category: "category",
      rate: "rate",
      ruleType: "rule_type",
      status: "status",
      priority: "priority"
    };

    for (const [key, col] of Object.entries(mapping)) {
      if (payload[key] !== undefined) {
        fields.push(`${col} = $${idx++}`);
        // Handle casing for country
        const val = key === "country" && payload[key] ? payload[key].toUpperCase() : payload[key];
        values.push(val);
      }
    }

    if (fields.length === 0) {
      res.json({ rule: formatRule(current) });
      return;
    }

    fields.push("updated_at = NOW()");
    values.push(req.params.id, tenantId);

    const result = await pool.query(
      `UPDATE tax_rules SET ${fields.join(", ")} WHERE id = $${idx++} AND tenant_id = $${idx++} RETURNING *`,
      values
    );

    res.json({ rule: formatRule(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to update tax rule" } });
  }
});

/**
 * DELETE /tax/rules/:id
 * Delete tax rule (admin only).
 */
router.delete("/rules/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `DELETE FROM tax_rules WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Tax rule not found" } });
      return;
    }

    res.json({ message: "Tax rule deleted successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to delete tax rule" } });
  }
});

/**
 * POST /tax/calculate
 * Calculate tax for amount (internal service route).
 * Body: { amount, country, state, category }
 */
router.post("/calculate", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const { amount, country, state, category } = req.body;

  if (amount === undefined || !country) {
    res.status(400).json({ error: { message: "amount and country are required" } });
    return;
  }

  try {
    // Select all potential matching active rules
    const result = await pool.query(
      `
        SELECT * FROM tax_rules
        WHERE tenant_id = $1
          AND country = $2
          AND status = 'active'
      `,
      [tenantId, country.toUpperCase()]
    );

    if (result.rowCount === 0) {
      res.json({
        amount: Number(amount),
        taxAmount: 0,
        rate: 0,
        totalAmount: Number(amount),
        appliedRule: null
      });
      return;
    }

    // Rank rules in memory to support specific matching
    // Criteria:
    // 1. priority DESC
    // 2. exact state match (non-null matches request state) DESC
    // 3. exact category match DESC
    const rules = result.rows;
    rules.sort((a, b) => {
      // Priority first
      if (b.priority !== a.priority) return b.priority - a.priority;

      // State match (exact state match is higher than null state)
      const aStateMatch = Boolean(a.state && state && a.state.toUpperCase() === state.toUpperCase());
      const bStateMatch = Boolean(b.state && state && b.state.toUpperCase() === state.toUpperCase());
      if (bStateMatch !== aStateMatch) return bStateMatch ? 1 : -1;

      // Category match
      const aCatMatch = Boolean(a.category && category && a.category.toLowerCase() === category.toLowerCase());
      const bCatMatch = Boolean(b.category && category && b.category.toLowerCase() === category.toLowerCase());
      if (bCatMatch !== aCatMatch) return bCatMatch ? 1 : -1;

      // Fallback: null state rule has priority over mismatched state rule
      const aStateNull = a.state === null;
      const bStateNull = b.state === null;
      if (bStateNull !== aStateNull) return bStateNull ? 1 : -1;

      return new Date(b.created_at) - new Date(a.created_at);
    });

    const rule = rules[0];
    const baseAmount = Number(amount);
    const rate = Number(rule.rate);
    let taxAmount = 0;
    let totalAmount = baseAmount;

    if (rule.rule_type === "exclusive") {
      taxAmount = baseAmount * rate;
      totalAmount = baseAmount + taxAmount;
    } else if (rule.rule_type === "inclusive") {
      taxAmount = baseAmount - (baseAmount / (1 + rate));
      totalAmount = baseAmount;
    }

    // Rounding
    taxAmount = Math.round(taxAmount * 100) / 100;
    totalAmount = Math.round(totalAmount * 100) / 100;

    res.json({
      amount: baseAmount,
      taxAmount,
      rate,
      totalAmount,
      appliedRule: {
        id: rule.id,
        name: rule.name,
        ruleType: rule.rule_type
      }
    });
  } catch (error) {
    res.status(500).json({ error: { message: "Tax calculation failed" } });
  }
});

app.use("/tax", router);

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
