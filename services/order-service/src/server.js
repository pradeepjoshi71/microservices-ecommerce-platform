import { randomUUID } from "node:crypto";
import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  createServiceClient,
  createOutboxWriter,
  requireInternalToken,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  createPgHealthChecker,
  createRabbitMqHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { OrderSagaOrchestrator } from "./services/saga/order-saga.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const outboxWriter = createOutboxWriter(pool, "order");
const cartClient = createServiceClient({ baseURL: config.CART_SERVICE_URL });
const paymentClient = createServiceClient({ baseURL: config.PAYMENT_SERVICE_URL });
const inventoryClient = createServiceClient({ baseURL: config.INVENTORY_SERVICE_URL });
const couponClient = createServiceClient({ baseURL: config.COUPON_SERVICE_URL });
const loyaltyClient = createServiceClient({ baseURL: config.LOYALTY_SERVICE_URL });
const walletClient = createServiceClient({ baseURL: config.WALLET_SERVICE_URL });
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);
let rabbitMq;

const createOrderSchema = z.object({
  paymentMethod: z.string().default("upi"),
  forcePaymentResult: z.enum(["success", "failure"]).optional(),
  idempotencyKey: z.string().optional()
});

function mapOrderRows(orderRows, itemRows) {
  return orderRows.map((order) => ({
    id: order.id,
    userId: order.user_id,
    sellerId: order.seller_id || null,
    status: order.status,
    paymentStatus: order.payment_status,
    paymentReference: order.payment_reference,
    totalAmount: Number(order.total_amount),
    currency: order.currency,
    tenantId: order.tenant_id,
    createdAt: order.created_at,
    items: itemRows
      .filter((item) => item.order_id === order.id)
      .map((item) => ({
        id: item.id,
        productId: item.product_id,
        sku: item.sku,
        name: item.name,
        unitPrice: Number(item.unit_price),
        quantity: item.quantity
      }))
  }));
}

router.get("/", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";
  try {
    const orderRows = await pool.query(
      `
        SELECT id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, created_at
        FROM orders
        WHERE user_id = $1 AND tenant_id = $2
        ORDER BY created_at DESC
      `,
      [req.user.sub, tenantId]
    );

    const orderIds = orderRows.rows.map((row) => row.id);
    const itemRows =
      orderIds.length > 0
        ? await pool.query(
            `
              SELECT id, order_id, product_id, sku, name, unit_price, quantity
              FROM order_items
              WHERE order_id = ANY($1::uuid[])
            `,
            [orderIds]
          )
        : { rows: [] };

    res.json({
      orders: mapOrderRows(orderRows.rows, itemRows.rows)
    });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch orders" }
    });
  }
});

/**
 * GET /orders/seller
 * Seller-scoped view: returns orders that were placed containing this seller's products.
 * Requires x-seller-id header. Tenant-scoped.
 */
router.get("/seller", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";
  const sellerId = req.headers["x-seller-id"];

  if (!sellerId) {
    res.status(400).json({ error: { message: "x-seller-id header is required" } });
    return;
  }

  try {
    const orderRows = await pool.query(
      `
        SELECT id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, created_at
        FROM orders
        WHERE seller_id = $1 AND tenant_id = $2
        ORDER BY created_at DESC
      `,
      [sellerId, tenantId]
    );

    const orderIds = orderRows.rows.map((row) => row.id);
    const itemRows =
      orderIds.length > 0
        ? await pool.query(
            `SELECT id, order_id, product_id, sku, name, unit_price, quantity FROM order_items WHERE order_id = ANY($1::uuid[])`,
            [orderIds]
          )
        : { rows: [] };

    res.json({ orders: mapOrderRows(orderRows.rows, itemRows.rows) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch seller orders" } });
  }
});

router.get("/:orderId", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";
  try {
    const orderRows = await pool.query(
      `
        SELECT id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, created_at
        FROM orders
        WHERE id = $1 AND user_id = $2 AND tenant_id = $3
      `,
      [req.params.orderId, req.user.sub, tenantId]
    );

    if (orderRows.rowCount === 0) {
      res.status(404).json({
        error: { message: "Order not found" }
      });
      return;
    }

    const itemRows = await pool.query(
      `
        SELECT id, order_id, product_id, sku, name, unit_price, quantity
        FROM order_items
        WHERE order_id = $1
      `,
      [req.params.orderId]
    );

    res.json({
      order: mapOrderRows(orderRows.rows, itemRows.rows)[0]
    });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch order" }
    });
  }
});

router.get("/internal/orders/:orderId", internalMiddleware, async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  try {
    const orderRows = await pool.query(
      `
        SELECT id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, created_at
        FROM orders
        WHERE id = $1 AND tenant_id = $2
      `,
      [req.params.orderId, tenantId]
    );

    if (orderRows.rowCount === 0) {
      res.status(404).json({
        error: { message: "Order not found" }
      });
      return;
    }

    const itemRows = await pool.query(
      `
        SELECT id, order_id, product_id, sku, name, unit_price, quantity
        FROM order_items
        WHERE order_id = $1
      `,
      [req.params.orderId]
    );

    res.json({
      order: mapOrderRows(orderRows.rows, itemRows.rows)[0]
    });
  } catch (error) {
    res.status(500).json({
      error: { message: error.message }
    });
  }
});

router.post("/", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user?.tenant_id || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = createOrderSchema.parse(req.body);
    const idempotencyKey = payload.idempotencyKey;

    if (idempotencyKey) {
      const existingOrderRows = await pool.query(
        `SELECT id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, created_at
         FROM orders
         WHERE idempotency_key = $1 AND tenant_id = $2`,
        [idempotencyKey, tenantId]
      );
      if (existingOrderRows.rowCount > 0) {
        const existingOrder = existingOrderRows.rows[0];
        const existingItems = await pool.query(
          `SELECT id, order_id, product_id, sku, name, unit_price, quantity
           FROM order_items
           WHERE order_id = $1`,
          [existingOrder.id]
        );
        res.json({
          order: mapOrderRows([existingOrder], existingItems.rows)[0]
        });
        return;
      }
    }

    const client = await pool.connect();
    const internalHeaders = {
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN,
      "x-tenant-id": tenantId
    };
    const cartResponse = await cartClient.get(`/cart/internal/${req.user.sub}`, {
      headers: internalHeaders
    });
    const cart = cartResponse.data.cart;

    if (!cart.items || cart.items.length === 0) {
      res.status(400).json({
        error: { message: "Cart is empty" }
      });
      return;
    }

    const inventoryResponse = await inventoryClient.post(
      "/inventory/internal/inventory/check",
      {
        items: cart.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity
        }))
      },
      { headers: internalHeaders }
    );

    if (!inventoryResponse.data.available) {
      res.status(409).json({
        error: { message: "One or more items are out of stock" },
        inventory: inventoryResponse.data.items
      });
      return;
    }

    if (config.NEW_SAGA_ENABLED) {
      const orchestrator = new OrderSagaOrchestrator({
        orderId: randomUUID(),
        userId: req.user.sub,
        tenantId,
        cart,
        paymentMethod: payload.paymentMethod,
        forcePaymentResult: payload.forcePaymentResult,
        clients: {
          couponClient,
          inventoryClient,
          walletClient,
          loyaltyClient,
          paymentClient
        }
      });

      const sagaRes = await orchestrator.execute();
      if (sagaRes.status === "failed") {
        res.status(400).json({
          error: { message: "Checkout failed", details: sagaRes.error }
        });
        client.release();
        return;
      }

      const orderId = orchestrator.orderId;
      const orderStatus = sagaRes.status;
      const paymentReference = sagaRes.paymentId || "mock-ref";

      await client.query("BEGIN");
      await client.query(
        `
          INSERT INTO orders (id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, idempotency_key)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `,
        [
          orderId,
          req.user.sub,
          req.headers["x-seller-id"] || null,
          orderStatus,
          orderStatus === "confirmed" ? "captured" : "pending_verification",
          paymentReference,
          cart.totalAmount,
          cart.currency,
          tenantId,
          idempotencyKey
        ]
      );

      for (const item of cart.items) {
        await client.query(
          `
            INSERT INTO order_items (order_id, product_id, sku, name, unit_price, quantity)
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            orderId,
            item.productId,
            item.sku,
            item.name,
            item.unitPrice,
            item.quantity
          ]
        );
      }

      if (orderStatus === "confirmed") {
        await outboxWriter.write(client, {
          aggregateId: orderId,
          eventType: "order.paid",
          payload: {
            orderId,
            userId: req.user.sub,
            totalAmount: cart.totalAmount,
            currency: cart.currency,
            tenantId,
            items: cart.items.map((item) => ({
              productId: item.productId,
              sku: item.sku,
              name: item.name,
              unitPrice: item.unitPrice,
              quantity: item.quantity
            }))
          },
          tenantId
        });
      }

      await client.query("COMMIT");

      if (orderStatus === "confirmed") {
        await rabbitMq.publish("order.created", {
          orderId,
          userId: req.user.sub,
          totalAmount: cart.totalAmount,
          currency: cart.currency,
          tenantId,
          items: cart.items.map((item) => ({
            productId: item.productId,
            sku: item.sku,
            name: item.name,
            unitPrice: item.unitPrice,
            quantity: item.quantity
          }))
        });

        await cartClient.delete(`/cart/internal/${req.user.sub}`, {
          headers: internalHeaders
        });
      }

      res.json({
        order: {
          id: orderId,
          userId: req.user.sub,
          status: orderStatus,
          totalAmount: cart.totalAmount,
          currency: cart.currency,
          items: cart.items
        }
      });
      client.release();
      return;
    }

    const orderId = randomUUID();
    // Propagate seller_id: if caller provides x-seller-id, associate this order with that seller
    const sellerId = req.headers["x-seller-id"] || null;
    let payment;

    try {
      const paymentResponse = await paymentClient.post(
        "/payments/authorize",
        {
          orderId,
          userId: req.user.sub,
          amount: cart.totalAmount,
          currency: cart.currency,
          paymentMethod: payload.paymentMethod,
          forceResult: payload.forcePaymentResult,
          idempotencyKey: idempotencyKey
        },
        { headers: internalHeaders }
      );

      payment = paymentResponse.data.payment;
    } catch (error) {
      if (error.response?.status === 402 && error.response?.data?.payment) {
        payment = error.response.data.payment;
      } else {
        throw error;
      }
    }
    const orderStatus = payment.status === "approved" ? "confirmed" : "payment_failed";

    await client.query("BEGIN");
    await client.query(
      `
        INSERT INTO orders (id, user_id, seller_id, status, payment_status, payment_reference, total_amount, currency, tenant_id, idempotency_key)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `,
      [
        orderId,
        req.user.sub,
        sellerId,
        orderStatus,
        payment.status,
        payment.paymentId,
        cart.totalAmount,
        cart.currency,
        tenantId,
        idempotencyKey
      ]
    );

    for (const item of cart.items) {
      await client.query(
        `
          INSERT INTO order_items (order_id, product_id, sku, name, unit_price, quantity)
          VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
          orderId,
          item.productId,
          item.sku,
          item.name,
          item.unitPrice,
          item.quantity
        ]
      );
    }

    if (payment.status === "approved") {
      await outboxWriter.write(client, {
        aggregateId: orderId,
        eventType: "order.paid",
        payload: {
          orderId,
          userId: req.user.sub,
          totalAmount: cart.totalAmount,
          currency: cart.currency,
          tenantId,
          items: cart.items.map((item) => ({
            productId: item.productId,
            sku: item.sku,
            name: item.name,
            unitPrice: item.unitPrice,
            quantity: item.quantity
          }))
        },
        tenantId
      });
    }

    await client.query("COMMIT");

    if (payment.status === "approved") {
      await rabbitMq.publish("order.created", {
        orderId,
        userId: req.user.sub,
        totalAmount: cart.totalAmount,
        currency: cart.currency,
        tenantId,
        items: cart.items.map((item) => ({
          productId: item.productId,
          sku: item.sku,
          name: item.name,
          unitPrice: item.unitPrice,
          quantity: item.quantity
        }))
      });

      await cartClient.delete(`/cart/internal/${req.user.sub}`, {
        headers: internalHeaders
      });
    } else {
      await rabbitMq.publish("order.payment_failed", {
        orderId,
        userId: req.user.sub,
        totalAmount: cart.totalAmount,
        currency: cart.currency,
        tenantId,
        reason: payment.reason
      });
    }

    res.status(payment.status === "approved" ? 201 : 402).json({
      order: {
        id: orderId,
        userId: req.user.sub,
        sellerId,
        status: orderStatus,
        paymentStatus: payment.status,
        paymentReference: payment.paymentId,
        totalAmount: cart.totalAmount,
        currency: cart.currency,
        tenantId,
        items: cart.items,
        createdAt: new Date().toISOString()
      }
    });
  } catch (error) {
    await client.query("ROLLBACK");

    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to place order" }
    });
  } finally {
    client.release();
  }
});

/**
 * GET /orders/internal/verified-purchase
 * Internal service endpoint to check if a user has a paid (confirmed) order containing the product.
 * Query: userId, productId
 * Gated by internal service token.
 */
router.get("/internal/verified-purchase", requireInternalToken(config.INTERNAL_SERVICE_TOKEN), async (req, res) => {
  const { userId, productId } = req.query;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  if (!userId || !productId) {
    res.status(400).json({ error: { message: "userId and productId are required in query" } });
    return;
  }

  try {
    const result = await pool.query(
      `
        SELECT 1 FROM orders o
        JOIN order_items oi ON o.id = oi.order_id
        WHERE o.user_id = $1
          AND o.tenant_id = $2
          AND o.status = 'confirmed'
          AND oi.product_id = $3
        LIMIT 1
      `,
      [userId, tenantId, productId]
    );

    res.json({ verified: result.rowCount > 0 });
  } catch (error) {
    res.status(500).json({ error: { message: error.message } });
  }
});

app.use("/orders", router);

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
