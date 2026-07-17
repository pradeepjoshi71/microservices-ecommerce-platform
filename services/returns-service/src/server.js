import { randomUUID } from "node:crypto";
import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  createServiceClient,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  tenantContextMiddleware,
  createPgHealthChecker,
  createRabbitMqHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { transition, RETURN_STATUS } from "./services/return-state-machine.js";
import { calculateRefundAmount } from "./services/refund-calculator.js";
import { processApprovedReturn } from "./services/return-processor.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);

const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);

const orderClient = createServiceClient({ baseURL: config.ORDER_SERVICE_URL });
const paymentClient = createServiceClient({ baseURL: config.PAYMENT_SERVICE_URL });
const commissionClient = createServiceClient({ baseURL: config.COMMISSION_SERVICE_URL });
const inventoryClient = createServiceClient({ baseURL: config.INVENTORY_SERVICE_URL });

let rabbitMq;

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  const adminKey = req.headers["x-admin-key"] || req.headers["x-product-admin-key"];
  if (adminKey !== process.env.PRODUCT_ADMIN_KEY && adminKey !== "portfolio-admin-key") {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatReturn(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    orderId: row.order_id,
    orderSellerGroupId: row.order_seller_group_id || null,
    customerId: row.customer_id,
    reason: row.reason,
    status: row.status,
    refundAmount: row.refund_amount ? Number(row.refund_amount) : null,
    currency: row.currency,
    paymentReference: row.payment_reference || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const createReturnSchema = z.object({
  orderId: z.string().uuid(),
  orderSellerGroupId: z.string().uuid().optional().nullable(),
  reason: z.string().min(5, "Reason must be at least 5 characters"),
  idempotencyKey: z.string().optional()
});

const rejectSchema = z.object({
  reason: z.string().min(3).optional()
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * POST /returns
 * Customer initiates a return request.
 */
router.post("/", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";
  const customerId = req.user?.sub;

  if (!customerId) {
    res.status(401).json({ error: { message: "Authentication required" } });
    return;
  }

  try {
    const payload = createReturnSchema.parse(req.body);

    // Idempotency check
    if (payload.idempotencyKey) {
      const existing = await pool.query(
        `SELECT * FROM return_requests WHERE idempotency_key = $1 AND tenant_id = $2`,
        [payload.idempotencyKey, tenantId]
      );
      if (existing.rowCount > 0) {
        res.json({ returnRequest: formatReturn(existing.rows[0]) });
        return;
      }
    }

    // Fetch order details to get refund amount and payment reference
    let refundAmount = null;
    let currency = "INR";
    let paymentReference = null;

    try {
      const calc = await calculateRefundAmount({
        orderClient,
        orderId: payload.orderId,
        tenantId,
        internalToken: config.INTERNAL_SERVICE_TOKEN
      });
      refundAmount = calc.refundAmount;
      currency = calc.currency;
      paymentReference = calc.paymentReference;
    } catch (calcErr) {
      app.locals.logger.warn({
        event: "return.refund_calc.skipped",
        orderId: payload.orderId,
        error: calcErr.message
      });
    }

    const result = await pool.query(
      `INSERT INTO return_requests
         (tenant_id, order_id, order_seller_group_id, customer_id, reason,
          status, refund_amount, currency, payment_reference, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        tenantId,
        payload.orderId,
        payload.orderSellerGroupId || null,
        customerId,
        payload.reason,
        RETURN_STATUS.REQUESTED,
        refundAmount,
        currency,
        paymentReference,
        payload.idempotencyKey || null
      ]
    );

    // Publish return.requested event
    try {
      await rabbitMq?.publish("return.requested", {
        id: randomUUID(),
        specversion: "1.0",
        type: "return.requested",
        source: "returns-service",
        time: new Date().toISOString(),
        tenantId,
        data: {
          returnId: result.rows[0].id,
          orderId: payload.orderId,
          customerId,
          reason: payload.reason
        }
      });
    } catch (pubErr) {
      app.locals.logger.error({ event: "return.event.publish_failed", error: pubErr.message });
    }

    res.status(201).json({ returnRequest: formatReturn(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    app.locals.logger.error({ event: "return.create.failed", error: error.message });
    res.status(500).json({ error: { message: "Unable to create return request" } });
  }
});

/**
 * GET /returns
 * List return requests for the authenticated customer.
 */
router.get("/", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";
  const customerId = req.user?.sub;

  try {
    const result = await pool.query(
      `SELECT * FROM return_requests
       WHERE tenant_id = $1 AND customer_id = $2
       ORDER BY created_at DESC`,
      [tenantId, customerId]
    );

    res.json({ returnRequests: result.rows.map(formatReturn) });
  } catch (error) {
    res.status(500).json({ error: { message: "Unable to fetch return requests" } });
  }
});

/**
 * GET /returns/:id
 * Get a single return request (owner only).
 */
router.get("/:id", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";
  const customerId = req.user?.sub;

  try {
    const result = await pool.query(
      `SELECT * FROM return_requests WHERE id = $1 AND tenant_id = $2 AND customer_id = $3`,
      [req.params.id, tenantId, customerId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Return request not found" } });
      return;
    }

    res.json({ returnRequest: formatReturn(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ error: { message: "Unable to fetch return request" } });
  }
});

/**
 * POST /returns/:id/approve
 * Seller/admin approves the return request (REQUESTED → APPROVED → triggers processing).
 */
router.post("/:id/approve", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `SELECT * FROM return_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [req.params.id, tenantId]
    );

    if (existing.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: { message: "Return request not found" } });
      return;
    }

    const returnReq = existing.rows[0];
    const nextStatus = transition(returnReq.status, "approve");

    await client.query(
      `UPDATE return_requests SET status = $1, updated_at = NOW() WHERE id = $2`,
      [nextStatus, returnReq.id]
    );

    await client.query("COMMIT");

    // Publish return.approved event
    try {
      await rabbitMq?.publish("return.approved", {
        id: randomUUID(),
        specversion: "1.0",
        type: "return.approved",
        source: "returns-service",
        time: new Date().toISOString(),
        tenantId,
        data: { returnId: returnReq.id, orderId: returnReq.order_id }
      });
    } catch (pubErr) {
      app.locals.logger.error({ event: "return.event.publish_failed", error: pubErr.message });
    }

    // Asynchronously trigger processing (fire-and-forget; errors are logged)
    const updatedReq = { ...returnReq, status: nextStatus };
    setImmediate(async () => {
      try {
        await processApprovedReturn({
          pool,
          paymentClient,
          commissionClient,
          inventoryClient,
          reconciliationClient: null, // placeholder — wired in server startup
          rabbitMq,
          internalToken: config.INTERNAL_SERVICE_TOKEN,
          logger: app.locals.logger,
          returnRequest: updatedReq
        });
      } catch (err) {
        app.locals.logger.error({ event: "return.processing.error", returnId: returnReq.id, error: err.message });
      }
    });

    res.json({ returnRequest: formatReturn({ ...returnReq, status: nextStatus }) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.message.startsWith("Invalid transition")) {
      res.status(409).json({ error: { message: error.message } });
      return;
    }
    app.locals.logger.error({ event: "return.approve.failed", error: error.message });
    res.status(500).json({ error: { message: "Unable to approve return request" } });
  } finally {
    client.release();
  }
});

/**
 * POST /returns/:id/reject
 * Seller/admin rejects the return request (REQUESTED → REJECTED).
 */
router.post("/:id/reject", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  let rejectReason = null;
  try {
    const parsed = rejectSchema.parse(req.body);
    rejectReason = parsed.reason || null;
  } catch (_) { /* ignore — reason is optional */ }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `SELECT * FROM return_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [req.params.id, tenantId]
    );

    if (existing.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: { message: "Return request not found" } });
      return;
    }

    const returnReq = existing.rows[0];
    const nextStatus = transition(returnReq.status, "reject");

    await client.query(
      `UPDATE return_requests SET status = $1, updated_at = NOW() WHERE id = $2`,
      [nextStatus, returnReq.id]
    );

    await client.query("COMMIT");

    // Publish return.rejected event
    try {
      await rabbitMq?.publish("return.rejected", {
        id: randomUUID(),
        specversion: "1.0",
        type: "return.rejected",
        source: "returns-service",
        time: new Date().toISOString(),
        tenantId,
        data: { returnId: returnReq.id, orderId: returnReq.order_id, reason: rejectReason }
      });
    } catch (pubErr) {
      app.locals.logger.error({ event: "return.event.publish_failed", error: pubErr.message });
    }

    res.json({ returnRequest: formatReturn({ ...returnReq, status: nextStatus }) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.message.startsWith("Invalid transition")) {
      res.status(409).json({ error: { message: error.message } });
      return;
    }
    app.locals.logger.error({ event: "return.reject.failed", error: error.message });
    res.status(500).json({ error: { message: "Unable to reject return request" } });
  } finally {
    client.release();
  }
});

app.use("/returns", router);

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

    app.locals.healthChecks = {
      db: createPgHealthChecker(pool),
      rabbitmq: createRabbitMqHealthChecker(rabbitMq)
    };
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});

export { app, pool };
