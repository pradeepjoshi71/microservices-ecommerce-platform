import { randomUUID } from "node:crypto";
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
  requireInternalToken,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { handleLoyaltyAccrualMessage } from "./consumers/index.js";
import { accruePoints } from "./accrual.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);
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
const loyaltyHoldSchema = z.object({
  userId: z.string().uuid(),
  points: z.coerce.number().int().positive(),
  reference: z.string().optional().nullable(),
  expiresAt: z.string().datetime()
});

const loyaltyActionSchema = z.object({
  holdId: z.string().uuid()
});

router.post("/internal/loyalty/hold", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const client = await pool.connect();
  try {
    const payload = loyaltyHoldSchema.parse(req.body);
    await client.query("BEGIN");

    // Get or create loyalty account
    const accountRes = await client.query(
      `INSERT INTO loyalty_accounts (tenant_id, user_id, points)
       VALUES ($1, $2, 0)
       ON CONFLICT (tenant_id, user_id) DO UPDATE
         SET updated_at = NOW()
       RETURNING *`,
      [tenantId, payload.userId]
    );

    const account = accountRes.rows[0];

    // Query active holds
    const holdsRes = await client.query(
      `SELECT COALESCE(SUM(points), 0)::int as total_held
       FROM loyalty_holds
       WHERE account_id = $1 AND status = 'HELD' AND expires_at > NOW()`,
      [account.id]
    );
    const totalHeld = holdsRes.rows[0].total_held;
    const availablePoints = account.points - totalHeld;

    if (availablePoints < payload.points) {
      throw new Error("Insufficient points for loyalty hold");
    }

    const holdId = randomUUID();
    await client.query(
      `INSERT INTO loyalty_holds (id, account_id, points, status, reference, expires_at, tenant_id)
       VALUES ($1, $2, $3, 'HELD', $4, $5, $6)`,
      [holdId, account.id, payload.points, payload.reference || null, payload.expiresAt, tenantId]
    );

    await client.query("COMMIT");
    res.json({ holdId, status: "HELD" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

router.post("/internal/loyalty/redeem", internalMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const payload = loyaltyActionSchema.parse(req.body);
    await client.query("BEGIN");

    const holdRes = await client.query(
      `SELECT * FROM loyalty_holds WHERE id = $1 AND status = 'HELD' AND expires_at > NOW() FOR UPDATE`,
      [payload.holdId]
    );

    if (holdRes.rowCount === 0) {
      throw new Error("Active hold not found or expired");
    }

    const hold = holdRes.rows[0];

    // Decrement loyalty account points
    await client.query(
      `UPDATE loyalty_accounts
       SET points = points - $1, updated_at = NOW()
       WHERE id = $2`,
      [hold.points, hold.account_id]
    );

    await client.query(
      `INSERT INTO loyalty_transactions (account_id, tenant_id, type, points, reference_id, description)
       VALUES ($1, $2, 'redemption', $3, $4, $5)`,
      [hold.account_id, hold.tenant_id, hold.points, hold.reference, `Hold redemption for ${hold.id}`]
    );

    await client.query(
      `UPDATE loyalty_holds
       SET status = 'DEBITED', updated_at = NOW()
       WHERE id = $1`,
      [payload.holdId]
    );

    await client.query("COMMIT");
    res.json({ status: "DEBITED" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

router.post("/internal/loyalty/release", internalMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const payload = loyaltyActionSchema.parse(req.body);
    await client.query("BEGIN");

    const holdRes = await client.query(
      `SELECT id FROM loyalty_holds WHERE id = $1 AND status = 'HELD' FOR UPDATE`,
      [payload.holdId]
    );

    if (holdRes.rowCount === 0) {
      throw new Error("Active hold not found");
    }

    await client.query(
      `UPDATE loyalty_holds
       SET status = 'RELEASED', updated_at = NOW()
       WHERE id = $1`,
      [payload.holdId]
    );

    await client.query("COMMIT");
    res.json({ status: "RELEASED" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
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
        await handleLoyaltyAccrualMessage(payload, headers, accruePoints, logger);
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
