import express from "express";
import {
  createPgPool,
  createServiceApp,
  createServiceClient,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  tenantContextMiddleware,
  createPgHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { runReconciliationSweep } from "./jobs/reconciliation-scheduler.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);

const orderClient = createServiceClient({ baseURL: config.ORDER_SERVICE_URL });
const paymentClient = createServiceClient({ baseURL: config.PAYMENT_SERVICE_URL });
const auditClient = createServiceClient({ baseURL: config.AUDIT_SERVICE_URL });

// Prometheus metrics counts
let reconciliationAttemptsSuccess = 0;
let reconciliationAttemptsFailed = 0;

async function emitAuditEvent({ tenantId, eventType, action, actorId, actorEmail, status, payload }) {
  try {
    await auditClient.post(
      "/audit/events",
      { tenantId, eventType, action, actorId, actorEmail, status, payload },
      { headers: { "x-internal-token": config.INTERNAL_SERVICE_TOKEN } }
    );
  } catch (error) {
    app.locals.logger.error({
      event: "audit.emission.failed",
      eventType,
      message: error.message
    });
  }
}

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({
      error: { message: "Missing or invalid admin key" }
    });
    return false;
  }
  return true;
}

const ambiguousOrderSchema = z.object({
  orderId: z.string().uuid(),
  reason: z.string().min(3),
  type: z.enum(["payment", "refund"]).default("payment")
});

const manualResolveSchema = z.object({
  ambiguousOrderId: z.string().uuid(),
  action: z.string().min(3)
});

router.post("/internal/reconciliation/ambiguous-orders", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  try {
    const payload = ambiguousOrderSchema.parse(req.body);
    const result = await pool.query(
      `INSERT INTO ambiguous_orders (order_id, reason, type, tenant_id)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [payload.orderId, payload.reason, payload.type, tenantId]
    );

    res.status(201).json({ ambiguousOrder: result.rows[0] });
  } catch (error) {
    res.status(400).json({ error: { message: error.message } });
  }
});

router.get("/internal/reconciliation/ambiguous-orders", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  try {
    const result = await pool.query(
      `SELECT * FROM ambiguous_orders WHERE tenant_id = $1 AND status = 'unresolved' ORDER BY created_at DESC`,
      [tenantId]
    );
    res.json({ ambiguousOrders: result.rows });
  } catch (error) {
    res.status(500).json({ error: { message: error.message } });
  }
});

router.post("/internal/reconciliation/resolve", internalMiddleware, async (req, res) => {
  if (!assertAdminKey(req, res)) return;

  const client = await pool.connect();
  try {
    const payload = manualResolveSchema.parse(req.body);
    await client.query("BEGIN");

    const ambRes = await client.query(
      `SELECT * FROM ambiguous_orders WHERE id = $1 FOR UPDATE`,
      [payload.ambiguousOrderId]
    );

    if (ambRes.rowCount === 0) {
      throw new Error("Ambiguous order record not found");
    }

    const amb = ambRes.rows[0];

    // Insert resolution attempt
    await client.query(
      `INSERT INTO resolution_attempts (ambiguous_order_id, action_taken, status)
       VALUES ($1, $2, 'SUCCESS')`,
      [amb.id, payload.action]
    );

    // Update status to resolved
    await client.query(
      `UPDATE ambiguous_orders
       SET status = 'resolved', updated_at = NOW()
       WHERE id = $1`,
      [amb.id]
    );

    // Emit audit event
    await emitAuditEvent({
      tenantId: amb.tenant_id,
      eventType: "order.reconciled",
      action: "reconciliation.manual",
      actorId: "admin",
      actorEmail: "admin@msep.internal",
      status: "SUCCESS",
      payload: { orderId: amb.order_id, action: payload.action }
    });

    await client.query("COMMIT");
    reconciliationAttemptsSuccess++;

    res.json({ success: true, message: "Order resolved successfully" });
  } catch (error) {
    await client.query("ROLLBACK");
    reconciliationAttemptsFailed++;
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

// Metrics endpoint
app.get("/metrics", (req, res) => {
  res.set("Content-Type", "text/plain");
  res.send(
    `# HELP reconciliation_attempts_total Total reconciliation attempts.\n` +
    `# TYPE reconciliation_attempts_total counter\n` +
    `reconciliation_attempts_total{status="SUCCESS"} ${reconciliationAttemptsSuccess}\n` +
    `reconciliation_attempts_total{status="FAILED"} ${reconciliationAttemptsFailed}\n`
  );
});

app.use("/reconciliation", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    app.locals.healthChecks = {
      db: createPgHealthChecker(pool)
    };

    // Trigger reconciliation sweep periodically
    setInterval(async () => {
      try {
        const count = await runReconciliationSweep({
          pool,
          orderClient,
          paymentClient,
          emitAuditEvent,
          logger: app.locals.logger
        });
        if (count > 0) {
          reconciliationAttemptsSuccess += count;
        }
      } catch (err) {
        reconciliationAttemptsFailed++;
        app.locals.logger.error("Error running reconciliation sweep:", err.message);
      }
    }, 15000);
  },
  onShutdown: async () => {
    await pool.end();
  }
});

export { app, pool };
