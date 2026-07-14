import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  createServiceClient,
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
const authMiddleware = authenticateRequest(config.JWT_SECRET);
let rabbitMq;

const auditClient = createServiceClient({ baseURL: config.AUDIT_SERVICE_URL });

// ─── Audit helper ────────────────────────────────────────────────────────────

async function emitAuditEvent({ tenantId, eventType, action, actorId, actorEmail, status, payload }) {
  try {
    await auditClient.post("/audit/events", { tenantId, eventType, action, actorId, actorEmail, status, payload });
  } catch (error) {
    app.locals.logger.error({ event: "audit.emission.failed", eventType, message: error.message });
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatSeller(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    businessName: row.business_name,
    businessEmail: row.business_email,
    phone: row.phone,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function formatVerification(row) {
  return {
    id: row.id,
    sellerId: row.seller_id,
    tenantId: row.tenant_id,
    status: row.status,
    notes: row.notes,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const sellerRegisterSchema = z.object({
  businessName: z.string().min(2).max(200),
  businessEmail: z.string().email(),
  phone: z.string().min(7).max(20).optional()
});

const sellerUpdateSchema = sellerRegisterSchema.partial();

const verificationDecisionSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  notes: z.string().max(1000).optional()
});

// ─── KYC State Machine ───────────────────────────────────────────────────────
// Valid transitions:
//   pending  → approved | rejected
//   rejected → pending  (re-application)
//   approved → (terminal — no further transitions)

const VALID_TRANSITIONS = {
  pending: ["approved", "rejected"],
  rejected: ["pending"],
  approved: []
};

function isValidTransition(currentStatus, nextStatus) {
  return VALID_TRANSITIONS[currentStatus]?.includes(nextStatus) ?? false;
}

// ─── Seller Routes ───────────────────────────────────────────────────────────

/**
 * POST /sellers/register
 * Seller signup: creates seller record + initial pending verification.
 * Requires valid JWT (user must be authenticated).
 */
router.post("/register", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const client = await pool.connect();

  try {
    const payload = sellerRegisterSchema.parse(req.body);

    await client.query("BEGIN");

    const sellerResult = await client.query(
      `
        INSERT INTO sellers (tenant_id, user_id, business_name, business_email, phone)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at
      `,
      [tenantId, userId, payload.businessName, payload.businessEmail, payload.phone ?? null]
    );

    const seller = sellerResult.rows[0];

    // Create initial verification record
    await client.query(
      `
        INSERT INTO seller_verifications (seller_id, tenant_id, status, submitted_at)
        VALUES ($1, $2, 'pending', NOW())
      `,
      [seller.id, tenantId]
    );

    await client.query("COMMIT");

    await emitAuditEvent({
      tenantId,
      eventType: "seller.registered",
      action: "register",
      actorId: userId,
      actorEmail: req.user.email,
      status: "success",
      payload: { sellerId: seller.id, businessName: seller.business_name }
    });

    if (rabbitMq) {
      await rabbitMq.publish("seller.registered", { sellerId: seller.id, userId, tenantId });
    }

    res.status(201).json({ seller: formatSeller(seller) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") {
      res.status(409).json({ error: { message: "Seller already registered for this account" } });
      return;
    }
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    logger.error({ event: "seller.register.failed", message: error.message });
    res.status(500).json({ error: { message: "Unable to register seller" } });
  } finally {
    client.release();
  }
});

/**
 * GET /sellers/me
 * Returns the authenticated user's seller profile (tenant-scoped).
 */
router.get("/me", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `SELECT id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at
       FROM sellers WHERE user_id = $1 AND tenant_id = $2`,
      [userId, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Seller profile not found" } });
      return;
    }

    res.json({ seller: formatSeller(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch seller profile" } });
  }
});

/**
 * GET /sellers
 * Lists all sellers for the tenant (admin only).
 */
router.get("/", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const { status } = req.query;

  try {
    const clauses = ["tenant_id = $1"];
    const values = [tenantId];

    if (status) {
      values.push(status);
      clauses.push(`status = $${values.length}`);
    }

    const result = await pool.query(
      `SELECT id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at
       FROM sellers WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC`,
      values
    );

    res.json({ sellers: result.rows.map(formatSeller) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to list sellers" } });
  }
});

/**
 * GET /sellers/:id
 * Returns a seller by ID (tenant-scoped).
 */
router.get("/:id", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at
       FROM sellers WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Seller not found" } });
      return;
    }

    res.json({ seller: formatSeller(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch seller" } });
  }
});

/**
 * PUT /sellers/:id
 * Updates seller business info. User can update their own; admin can update any.
 */
router.put("/:id", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const isAdmin = req.headers["x-admin-key"] === config.PRODUCT_ADMIN_KEY;

  try {
    const payload = sellerUpdateSchema.parse(req.body);

    // Ownership check: non-admin can only edit their own seller
    const ownerClause = isAdmin ? "" : `AND user_id = '${userId}'`;
    const check = await pool.query(
      `SELECT id, user_id FROM sellers WHERE id = $1 AND tenant_id = $2 ${ownerClause}`,
      [req.params.id, tenantId]
    );

    if (check.rowCount === 0) {
      res.status(isAdmin ? 404 : 403).json({ error: { message: isAdmin ? "Seller not found" : "Access denied" } });
      return;
    }

    const fields = [];
    const values = [];
    let idx = 1;

    if (payload.businessName !== undefined) { fields.push(`business_name = $${idx++}`); values.push(payload.businessName); }
    if (payload.businessEmail !== undefined) { fields.push(`business_email = $${idx++}`); values.push(payload.businessEmail); }
    if (payload.phone !== undefined) { fields.push(`phone = $${idx++}`); values.push(payload.phone); }

    if (fields.length === 0) {
      res.json({ seller: formatSeller(check.rows[0]) });
      return;
    }

    fields.push(`updated_at = NOW()`);
    values.push(req.params.id, tenantId);

    const result = await pool.query(
      `UPDATE sellers SET ${fields.join(", ")}
       WHERE id = $${idx++} AND tenant_id = $${idx++}
       RETURNING id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at`,
      values
    );

    res.json({ seller: formatSeller(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    logger.error({ event: "seller.update.failed", message: error.message });
    res.status(500).json({ error: { message: "Unable to update seller" } });
  }
});

// ─── Verification Routes ─────────────────────────────────────────────────────

/**
 * GET /sellers/:id/verification
 * Returns the latest verification record for a seller.
 */
router.get("/:id/verification", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT id, seller_id, tenant_id, status, notes, submitted_at, reviewed_at, reviewed_by, created_at, updated_at
       FROM seller_verifications
       WHERE seller_id = $1 AND tenant_id = $2
       ORDER BY created_at DESC LIMIT 1`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Verification record not found" } });
      return;
    }

    res.json({ verification: formatVerification(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch verification status" } });
  }
});

/**
 * POST /sellers/:id/verification/submit
 * Seller re-submits for review (rejected → pending).
 * Also creates a fresh pending record for rejected sellers.
 */
router.post("/:id/verification/submit", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const client = await pool.connect();

  try {
    // Only the seller's own user can submit
    const sellerCheck = await client.query(
      `SELECT id, status FROM sellers WHERE id = $1 AND user_id = $2 AND tenant_id = $3`,
      [req.params.id, userId, tenantId]
    );

    if (sellerCheck.rowCount === 0) {
      res.status(403).json({ error: { message: "Access denied" } });
      return;
    }

    const seller = sellerCheck.rows[0];
    if (seller.status === "approved") {
      res.status(409).json({ error: { message: "Seller is already approved" } });
      return;
    }

    // Get latest verification
    const verResult = await client.query(
      `SELECT id, status FROM seller_verifications WHERE seller_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT 1`,
      [req.params.id, tenantId]
    );

    await client.query("BEGIN");

    let verification;
    if (verResult.rowCount === 0 || verResult.rows[0].status === "rejected") {
      // Create a new pending verification (re-application after rejection)
      const insertResult = await client.query(
        `INSERT INTO seller_verifications (seller_id, tenant_id, status, submitted_at)
         VALUES ($1, $2, 'pending', NOW())
         RETURNING id, seller_id, tenant_id, status, notes, submitted_at, reviewed_at, reviewed_by, created_at, updated_at`,
        [req.params.id, tenantId]
      );
      verification = insertResult.rows[0];

      // Reset seller status to pending
      await client.query(
        `UPDATE sellers SET status = 'pending', updated_at = NOW() WHERE id = $1`,
        [req.params.id]
      );
    } else {
      // Already pending — just update submitted_at timestamp
      const updateResult = await client.query(
        `UPDATE seller_verifications SET submitted_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING id, seller_id, tenant_id, status, notes, submitted_at, reviewed_at, reviewed_by, created_at, updated_at`,
        [verResult.rows[0].id]
      );
      verification = updateResult.rows[0];
    }

    await client.query("COMMIT");
    res.json({ verification: formatVerification(verification) });
  } catch (_error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: { message: "Unable to submit verification" } });
  } finally {
    client.release();
  }
});

/**
 * PUT /sellers/:id/verification/decision
 * Admin approves or rejects a seller verification.
 * Enforces KYC state machine transitions.
 */
router.put("/:id/verification/decision", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const reviewerId = req.headers["x-reviewer-id"] || null;
  const client = await pool.connect();

  try {
    const payload = verificationDecisionSchema.parse(req.body);

    const verResult = await client.query(
      `SELECT sv.id AS ver_id, sv.status AS ver_status
       FROM seller_verifications sv
       WHERE sv.seller_id = $1 AND sv.tenant_id = $2
       ORDER BY sv.created_at DESC LIMIT 1`,
      [req.params.id, tenantId]
    );

    if (verResult.rowCount === 0) {
      res.status(404).json({ error: { message: "No pending verification found" } });
      return;
    }

    const { ver_id, ver_status } = verResult.rows[0];

    if (!isValidTransition(ver_status, payload.decision)) {
      res.status(409).json({
        error: { message: `Cannot transition from '${ver_status}' to '${payload.decision}'` }
      });
      return;
    }

    await client.query("BEGIN");

    const verUpdate = await client.query(
      `UPDATE seller_verifications
       SET status = $1, notes = $2, reviewed_at = NOW(), reviewed_by = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING id, seller_id, tenant_id, status, notes, submitted_at, reviewed_at, reviewed_by, created_at, updated_at`,
      [payload.decision, payload.notes ?? null, reviewerId, ver_id]
    );

    // Mirror status onto seller record
    await client.query(
      `UPDATE sellers SET status = $1, updated_at = NOW() WHERE id = $2`,
      [payload.decision, req.params.id]
    );

    await client.query("COMMIT");

    const verification = verUpdate.rows[0];

    await emitAuditEvent({
      tenantId,
      eventType: `seller.verification.${payload.decision}`,
      action: "decision",
      actorId: reviewerId,
      status: "success",
      payload: { sellerId: req.params.id, decision: payload.decision }
    });

    if (rabbitMq) {
      await rabbitMq.publish(`seller.verification.${payload.decision}`, {
        sellerId: req.params.id,
        tenantId,
        decision: payload.decision
      });
    }

    res.json({ verification: formatVerification(verification) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    logger.error({ event: "seller.verification.decision.failed", message: error.message });
    res.status(500).json({ error: { message: "Unable to process verification decision" } });
  } finally {
    client.release();
  }
});

app.use("/sellers", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});

export { app, pool };
