import { randomUUID } from "node:crypto";
import express from "express";
import {
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  tenantContextMiddleware,
  createPgHealthChecker,
  createRabbitMqHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);
let rabbitMq;

const inventorySeedSchema = z.object({
  productId: z.string().uuid(),
  sku: z.string().min(3),
  availableQuantity: z.coerce.number().int().min(0),
  reorderThreshold: z.coerce.number().int().min(0).default(5),
  tenantId: z.string().uuid().optional(),
  sellerId: z.string().uuid().optional()
});

const checkSchema = z.object({
  items: z.array(
    z.object({
      productId: z.string().uuid(),
      quantity: z.coerce.number().int().positive()
    })
  )
});

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({
      error: { message: "Missing or invalid admin key" }
    });
    return false;
  }

  return true;
}

router.get("/:productId", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const requestSellerId = req.headers["x-seller-id"] || null;

  const result = await pool.query(
    `
      SELECT product_id, sku, available_quantity, reserved_quantity, reorder_threshold, tenant_id, seller_id, updated_at
      FROM inventory
      WHERE product_id = $1 AND tenant_id = $2
    `,
    [req.params.productId, tenantId]
  );

  if (result.rowCount === 0) {
    res.status(404).json({
      error: { message: "Inventory item not found" }
    });
    return;
  }

  const row = result.rows[0];

  // Authz: seller can only read inventory for their own products
  if (requestSellerId && row.seller_id && row.seller_id !== requestSellerId) {
    res.status(403).json({ error: { message: "Seller can only access their own inventory" } });
    return;
  }

  res.json({
    inventory: {
      productId: row.product_id,
      sku: row.sku,
      availableQuantity: row.available_quantity,
      reservedQuantity: row.reserved_quantity,
      reorderThreshold: row.reorder_threshold,
      tenantId: row.tenant_id,
      sellerId: row.seller_id || null,
      updatedAt: row.updated_at
    }
  });
});

router.post("/internal/inventory/check", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const requestSellerId = req.headers["x-seller-id"] || null;
  try {
    const payload = checkSchema.parse(req.body);
    const availability = [];

    for (const item of payload.items) {
      const result = await pool.query(
        `
          SELECT product_id, sku, available_quantity, reserved_quantity, tenant_id, seller_id
          FROM inventory
          WHERE product_id = $1 AND tenant_id = $2
        `,
        [item.productId, tenantId]
      );

      const row = result.rows[0];

      // Authz: if seller context present, only count availability for seller's own inventory
      if (requestSellerId && row?.seller_id && row.seller_id !== requestSellerId) {
        availability.push({
          productId: item.productId,
          quantityRequested: item.quantity,
          availableQuantity: 0,
          reservedQuantity: 0,
          isAvailable: false,
          sku: null,
          tenantId,
          sellerId: null,
          error: "Access denied"
        });
        continue;
      }

      const isAvailable = Boolean(row) && row.available_quantity >= item.quantity;

      availability.push({
        productId: item.productId,
        quantityRequested: item.quantity,
        availableQuantity: row?.available_quantity || 0,
        reservedQuantity: row?.reserved_quantity || 0,
        isAvailable,
        sku: row?.sku || null,
        tenantId: row?.tenant_id || tenantId,
        sellerId: row?.seller_id || null
      });
    }

    res.json({
      available: availability.every((item) => item.isAvailable),
      items: availability
    });
  } catch (error) {
    res.status(400).json({
      error: { message: error.message }
    });
  }
});

router.post("/admin/inventory/seed", async (req, res) => {
  if (!assertAdminKey(req, res)) {
    return;
  }

  const items = Array.isArray(req.body?.items) ? req.body.items : [];

  try {
    const seeded = [];

    for (const item of items) {
      const payload = inventorySeedSchema.parse(item);
      const tenantId = req.tenantId || payload.tenantId || "00000000-0000-0000-0000-000000000000";
      const sellerId = req.headers["x-seller-id"] || payload.sellerId || null;
      const result = await pool.query(
        `
          INSERT INTO inventory (product_id, sku, available_quantity, reorder_threshold, tenant_id, seller_id)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (product_id) DO UPDATE
          SET sku = EXCLUDED.sku,
              available_quantity = EXCLUDED.available_quantity,
              reorder_threshold = EXCLUDED.reorder_threshold,
              tenant_id = EXCLUDED.tenant_id,
              seller_id = EXCLUDED.seller_id,
              updated_at = NOW()
          RETURNING product_id, sku, available_quantity, reserved_quantity, reorder_threshold, tenant_id, seller_id, updated_at
        `,
        [
          payload.productId,
          payload.sku,
          payload.availableQuantity,
          payload.reorderThreshold,
          tenantId,
          sellerId
        ]
      );

      seeded.push(result.rows[0]);
    }

    res.json({
      items: seeded.map((row) => ({
        productId: row.product_id,
        sku: row.sku,
        availableQuantity: row.available_quantity,
        reservedQuantity: row.reserved_quantity,
        reorderThreshold: row.reorder_threshold,
        tenantId: row.tenant_id,
        sellerId: row.seller_id || null,
        updatedAt: row.updated_at
      }))
    });
  } catch (error) {
    res.status(500).json({
      error: { message: error.message || "Unable to seed inventory" }
    });
  }
const reserveSchema = z.object({
  items: z.array(
    z.object({
      productId: z.string().uuid(),
      quantity: z.coerce.number().int().positive()
    })
  ),
  expiresAt: z.string().datetime()
});

const actionSchema = z.object({
  reservationId: z.string().uuid()
});

router.post("/internal/inventory/reserve", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const client = await pool.connect();
  try {
    const payload = reserveSchema.parse(req.body);
    await client.query("BEGIN");

    for (const item of payload.items) {
      const checkRes = await client.query(
        `SELECT available_quantity FROM inventory WHERE product_id = $1 AND tenant_id = $2 FOR UPDATE`,
        [item.productId, tenantId]
      );
      if (checkRes.rowCount === 0 || checkRes.rows[0].available_quantity < item.quantity) {
        throw new Error(`Insufficient inventory for product ${item.productId}`);
      }
    }

    const reservationId = randomUUID();
    for (const item of payload.items) {
      await client.query(
        `UPDATE inventory
         SET available_quantity = available_quantity - $1,
             reserved_quantity = reserved_quantity + $1,
             updated_at = NOW()
         WHERE product_id = $2 AND tenant_id = $3`,
        [item.quantity, item.productId, tenantId]
      );
      await client.query(
        `INSERT INTO inventory_reservations (id, product_id, quantity, expires_at, tenant_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [reservationId, item.productId, item.quantity, payload.expiresAt, tenantId]
      );
    }

    await client.query("COMMIT");
    res.json({ reservationId, status: "active" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

router.post("/internal/inventory/confirm", internalMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const payload = actionSchema.parse(req.body);
    await client.query("BEGIN");

    const resRows = await client.query(
      `SELECT product_id, quantity, tenant_id FROM inventory_reservations
       WHERE id = $1 AND status = 'active' AND expires_at > NOW() FOR UPDATE`,
      [payload.reservationId]
    );

    if (resRows.rowCount === 0) {
      throw new Error("Reservation not found, completed, or expired");
    }

    for (const r of resRows.rows) {
      await client.query(
        `UPDATE inventory
         SET reserved_quantity = reserved_quantity - $1,
             updated_at = NOW()
         WHERE product_id = $2 AND tenant_id = $3`,
        [r.quantity, r.product_id, r.tenant_id]
      );
    }

    await client.query(
      `UPDATE inventory_reservations
       SET status = 'completed'
       WHERE id = $1`,
      [payload.reservationId]
    );

    await client.query("COMMIT");
    res.json({ status: "completed" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: { message: error.message } });
  } finally {
    client.release();
  }
});

router.post("/internal/inventory/release", internalMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const payload = actionSchema.parse(req.body);
    await client.query("BEGIN");

    const resRows = await client.query(
      `SELECT product_id, quantity, tenant_id FROM inventory_reservations
       WHERE id = $1 AND status = 'active' FOR UPDATE`,
      [payload.reservationId]
    );

    if (resRows.rowCount === 0) {
      throw new Error("Active reservation not found");
    }

    for (const r of resRows.rows) {
      await client.query(
        `UPDATE inventory
         SET available_quantity = available_quantity + $1,
             reserved_quantity = reserved_quantity - $1,
             updated_at = NOW()
         WHERE product_id = $2 AND tenant_id = $3`,
        [r.quantity, r.product_id, r.tenant_id]
      );
    }

    await client.query(
      `UPDATE inventory_reservations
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

const restockSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.coerce.number().int().positive(),
  reason: z.string().optional().default("return_completed")
});

router.post("/internal/restock", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = restockSchema.parse(req.body);

    const result = await pool.query(
      `UPDATE inventory
         SET available_quantity = available_quantity + $1,
             updated_at = NOW()
       WHERE product_id = $2 AND tenant_id = $3
       RETURNING product_id, sku, available_quantity, reserved_quantity, reorder_threshold, tenant_id, seller_id, updated_at`,
      [payload.quantity, payload.productId, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Inventory item not found" } });
      return;
    }

    const row = result.rows[0];
    res.json({
      inventory: {
        productId: row.product_id,
        sku: row.sku,
        availableQuantity: row.available_quantity,
        reservedQuantity: row.reserved_quantity,
        reorderThreshold: row.reorder_threshold,
        tenantId: row.tenant_id,
        sellerId: row.seller_id || null,
        updatedAt: row.updated_at
      },
      restockedBy: payload.quantity,
      reason: payload.reason
    });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to restock inventory" } });
  }
});

app.use("/inventory", router);

async function reserveInventoryForOrder(event) {
  const client = await pool.connect();
  const tenantId = event.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    await client.query("BEGIN");

    for (const item of event.items) {
      const updateResult = await client.query(
        `
          UPDATE inventory
          SET available_quantity = available_quantity - $2,
              reserved_quantity = reserved_quantity + $2,
              updated_at = NOW()
          WHERE product_id = $1 AND tenant_id = $3
            AND available_quantity >= $2
          RETURNING product_id
        `,
        [item.productId, item.quantity, tenantId]
      );

      if (updateResult.rowCount === 0) {
        throw new Error(`Insufficient inventory for product ${item.productId}`);
      }
    }

    await client.query("COMMIT");
    await rabbitMq.publish("inventory.updated", {
      orderId: event.orderId,
      userId: event.userId,
      tenantId,
      items: event.items
    });
  } catch (error) {
    await client.query("ROLLBACK");
    await rabbitMq.publish("inventory.insufficient", {
      orderId: event.orderId,
      userId: event.userId,
      tenantId,
      error: error.message,
      items: event.items
    });
    throw error;
  } finally {
    client.release();
  }
}

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    app.locals.healthChecks = {
      db: createPgHealthChecker(pool)
    };

    const { reapExpiredReservations } = await import("./jobs/reaper.js");
    setInterval(async () => {
      try {
        await reapExpiredReservations(pool);
      } catch (err) {
        console.error("Error in inventory TTL reaper:", err.message);
      }
    }, 10000);

    if (config.SERVICE_MODE !== "api") {
      rabbitMq = await createRabbitMqClient({
        url: config.RABBITMQ_URL,
        serviceName: config.SERVICE_NAME,
        logger: app.locals.logger
      });
      app.locals.healthChecks.rabbitmq = createRabbitMqHealthChecker(rabbitMq);
      await rabbitMq.consume({
        queue: "inventory-service.orders",
        bindings: ["order.created"],
        onMessage: reserveInventoryForOrder
      });
    }
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});
