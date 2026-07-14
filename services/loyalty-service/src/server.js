import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { accruePoints } from "./accrual.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
let rabbitMq;

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatAccount(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    points: row.points,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function formatTx(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    tenantId: row.tenant_id,
    type: row.type,
    points: row.points,
    referenceId: row.reference_id,
    description: row.description,
    createdAt: row.created_at
  };
}



// ─── Schemas ────────────────────────────────────────────────────────────────

const redeemPointsSchema = z.object({
  points: z.coerce.number().int().positive(),
  referenceId: z.string().optional().nullable(),
  description: z.string().optional().nullable()
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /loyalty/me
 * Retrieve current user's points balance and transactions list.
 */
router.get("/me", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Get or create loyalty account
    const accountRes = await client.query(
      `
        INSERT INTO loyalty_accounts (tenant_id, user_id, points)
        VALUES ($1, $2, 0)
        ON CONFLICT (tenant_id, user_id) DO UPDATE
          SET updated_at = NOW()
        RETURNING *
      `,
      [tenantId, userId]
    );
    const account = accountRes.rows[0];

    // Fetch transactions
    const txsRes = await client.query(
      `SELECT * FROM loyalty_transactions WHERE account_id = $1 ORDER BY created_at DESC`,
      [account.id]
    );

    await client.query("COMMIT");

    res.json({
      account: formatAccount(account),
      transactions: txsRes.rows.map(formatTx)
    });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: { message: "Unable to retrieve loyalty details" } });
  } finally {
    client.release();
  }
});

/**
 * POST /loyalty/redeem
 * Redeems points from the user's loyalty account.
 */
router.post("/redeem", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const payload = redeemPointsSchema.parse(req.body);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Lock loyalty account
      const accountRes = await client.query(
        `SELECT * FROM loyalty_accounts WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`,
        [tenantId, userId]
      );

      if (accountRes.rowCount === 0) {
        res.status(400).json({ error: { message: "Loyalty account not found" } });
        await client.query("ROLLBACK");
        return;
      }

      const account = accountRes.rows[0];

      // Check balance
      if (account.points < payload.points) {
        res.status(400).json({ error: { message: "Insufficient loyalty points" } });
        await client.query("ROLLBACK");
        return;
      }

      // Perform redemption
      const updatedRes = await client.query(
        `UPDATE loyalty_accounts SET points = points - $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [payload.points, account.id]
      );
      const updatedAccount = updatedRes.rows[0];

      // Record transaction
      const txRes = await client.query(
        `
          INSERT INTO loyalty_transactions (account_id, tenant_id, type, points, reference_id, description)
          VALUES ($1, $2, 'redemption', $3, $4, $5)
          RETURNING *
        `,
        [
          updatedAccount.id,
          tenantId,
          payload.points,
          payload.referenceId || null,
          payload.description || "Points redeemed"
        ]
      );

      await client.query("COMMIT");
      res.json({
        account: formatAccount(updatedAccount),
        transaction: formatTx(txRes.rows[0])
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    logger.error({ event: "loyalty.redemption.failed", error: error.message });
    res.status(500).json({ error: { message: "Loyalty redemption failed" } });
  }
});

app.use("/loyalty", router);

// Start RabbitMQ subscription for points accrual
async function startRabbitMqSubscription() {
  const logger = app.locals.logger;
  try {
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger
    });

    await rabbitMq.consume({
      queue: "loyalty-order-paid-queue",
      bindings: ["order.paid"],
      onMessage: async (payload, routingKey, headers) => {
        logger.info({ event: "order_paid.received", orderId: payload.orderId });
        await accruePoints({
          userId: payload.userId,
          totalAmount: payload.totalAmount,
          tenantId: payload.tenantId || headers["x-tenant-id"],
          orderId: payload.orderId
        });
      }
    });

    logger.info({ event: "rabbitmq.subscription.started", queue: "loyalty-order-paid-queue" });
  } catch (err) {
    logger.error({ event: "rabbitmq.subscription.failed", error: err.message });
  }
}

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    await startRabbitMqSubscription();
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});

export { app, pool };
