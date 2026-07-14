import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createServiceApp,
  createOutboxWriter,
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

// Outbox writer for wallet aggregate
const outboxWriter = createOutboxWriter(pool, "wallet");

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatWallet(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    balance: Number(row.balance),
    currency: row.currency,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function formatTx(row) {
  return {
    id: row.id,
    walletId: row.wallet_id,
    tenantId: row.tenant_id,
    type: row.type,
    amount: Number(row.amount),
    reference: row.reference,
    description: row.description,
    createdAt: row.created_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const walletMutationSchema = z.object({
  amount: z.coerce.number().positive(),
  currency: z.string().default("USD"),
  reference: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  userId: z.string().uuid().optional().nullable() // Admin path can specify user
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /wallets/me
 * Fetch own wallet (auto-creates if missing).
 */
router.get("/me", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `
        INSERT INTO wallets (tenant_id, user_id, balance, currency)
        VALUES ($1, $2, 0.000000, 'USD')
        ON CONFLICT (tenant_id, user_id) DO UPDATE
          SET updated_at = wallets.updated_at
        RETURNING *
      `,
      [tenantId, userId]
    );

    res.json({ wallet: formatWallet(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch wallet" } });
  }
});

/**
 * POST /wallets/credit
 * Credits the wallet balance (atomic transaction + outbox event).
 */
router.post("/credit", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const isAdmin = req.headers["x-admin-key"] === config.PRODUCT_ADMIN_KEY;

  try {
    const payload = walletMutationSchema.parse(req.body);
    const targetUserId = isAdmin && payload.userId ? payload.userId : req.user.sub;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // 1. Lock / Upsert Wallet
      const walletRes = await client.query(
        `
          INSERT INTO wallets (tenant_id, user_id, balance, currency)
          VALUES ($1, $2, 0.000000, $3)
          ON CONFLICT (tenant_id, user_id) DO UPDATE
            SET updated_at = NOW()
          RETURNING *
        `,
        [tenantId, targetUserId, payload.currency]
      );
      
      const wallet = walletRes.rows[0];

      // Lock row
      const lockRes = await client.query(
        `SELECT * FROM wallets WHERE id = $1 FOR UPDATE`,
        [wallet.id]
      );
      const currentWallet = lockRes.rows[0];

      // 2. Perform Credit
      const updatedRes = await client.query(
        `UPDATE wallets SET balance = balance + $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [payload.amount, currentWallet.id]
      );
      const updatedWallet = updatedRes.rows[0];

      // 3. Record Transaction
      const txRes = await client.query(
        `
          INSERT INTO wallet_transactions (wallet_id, tenant_id, type, amount, reference, description)
          VALUES ($1, $2, 'credit', $3, $4, $5)
          RETURNING *
        `,
        [updatedWallet.id, tenantId, payload.amount, payload.reference || null, payload.description || null]
      );

      // 4. Write to Outbox (joins transaction atomically)
      await outboxWriter.write(client, {
        aggregateId: updatedWallet.id,
        eventType: "wallet.credited",
        payload: {
          walletId: updatedWallet.id,
          userId: targetUserId,
          amount: payload.amount,
          newBalance: Number(updatedWallet.balance),
          reference: payload.reference || null,
          transactionId: txRes.rows[0].id
        },
        tenantId
      });

      await client.query("COMMIT");
      res.json({
        wallet: formatWallet(updatedWallet),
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
    logger.error({ event: "wallet.credit.failed", message: error.message });
    res.status(500).json({ error: { message: "Credit operation failed" } });
  }
});

/**
 * POST /wallets/debit
 * Debits the wallet balance (atomic transaction + check + outbox event).
 */
router.post("/debit", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const isAdmin = req.headers["x-admin-key"] === config.PRODUCT_ADMIN_KEY;

  try {
    const payload = walletMutationSchema.parse(req.body);
    const targetUserId = isAdmin && payload.userId ? payload.userId : req.user.sub;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Lock Wallet
      const walletRes = await client.query(
        `SELECT * FROM wallets WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`,
        [tenantId, targetUserId]
      );

      if (walletRes.rowCount === 0) {
        res.status(400).json({ error: { message: "Wallet not found" } });
        await client.query("ROLLBACK");
        return;
      }

      const wallet = walletRes.rows[0];

      // Check balance
      if (Number(wallet.balance) < payload.amount) {
        res.status(400).json({ error: { message: "Insufficient balance" } });
        await client.query("ROLLBACK");
        return;
      }

      // Perform Debit
      const updatedRes = await client.query(
        `UPDATE wallets SET balance = balance - $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [payload.amount, wallet.id]
      );
      const updatedWallet = updatedRes.rows[0];

      // Record Transaction
      const txRes = await client.query(
        `
          INSERT INTO wallet_transactions (wallet_id, tenant_id, type, amount, reference, description)
          VALUES ($1, $2, 'debit', $3, $4, $5)
          RETURNING *
        `,
        [updatedWallet.id, tenantId, payload.amount, payload.reference || null, payload.description || null]
      );

      // Write to Outbox (joins transaction atomically)
      await outboxWriter.write(client, {
        aggregateId: updatedWallet.id,
        eventType: "wallet.debited",
        payload: {
          walletId: updatedWallet.id,
          userId: targetUserId,
          amount: payload.amount,
          newBalance: Number(updatedWallet.balance),
          reference: payload.reference || null,
          transactionId: txRes.rows[0].id
        },
        tenantId
      });

      await client.query("COMMIT");
      res.json({
        wallet: formatWallet(updatedWallet),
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
    logger.error({ event: "wallet.debit.failed", message: error.message });
    res.status(500).json({ error: { message: "Debit operation failed" } });
  }
});

/**
 * GET /wallets/transactions
 * Retrieve transaction history for user.
 */
router.get("/transactions", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `
        SELECT t.* FROM wallet_transactions t
        JOIN wallets w ON t.wallet_id = w.id
        WHERE w.user_id = $1 AND w.tenant_id = $2
        ORDER BY t.created_at DESC
      `,
      [userId, tenantId]
    );

    res.json({ transactions: result.rows.map(formatTx) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch transaction history" } });
  }
});

app.use("/wallets", router);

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
