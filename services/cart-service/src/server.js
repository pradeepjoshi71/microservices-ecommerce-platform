import express from "express";
import {
  authenticateRequest,
  createRedisConnection,
  createServiceApp,
  createServiceClient,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  createRedisHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);
const productClient = createServiceClient({ baseURL: config.PRODUCT_SERVICE_URL });
let redis;

const addItemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.coerce.number().int().positive().max(10)
});

function cartKey(userId) {
  return `cart:${userId}`;
}

async function getCart(userId) {
  const cart = await redis.get(cartKey(userId));
  return cart ? JSON.parse(cart) : { items: [], updatedAt: new Date().toISOString() };
}

async function persistCart(userId, cart) {
  await redis.set(
    cartKey(userId),
    JSON.stringify({
      ...cart,
      updatedAt: new Date().toISOString()
    }),
    { EX: 60 * 60 * 24 }
  );
}

function calculateSummary(cart) {
  const totalAmount = cart.items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  );

  return {
    ...cart,
    totalAmount,
    itemCount: cart.items.reduce((sum, item) => sum + item.quantity, 0),
    currency: cart.items[0]?.currency || "INR"
  };
}

router.get("/", authMiddleware, async (req, res) => {
  const cart = calculateSummary(await getCart(req.user.sub));
  res.json({ cart });
});

router.post("/items", authMiddleware, async (req, res) => {
  try {
    const payload = addItemSchema.parse(req.body);
    const productResponse = await productClient.get(`/products/${payload.productId}`);
    const product = productResponse.data.product;
    const cart = await getCart(req.user.sub);
    const existingItem = cart.items.find((item) => item.productId === payload.productId);

    if (existingItem) {
      existingItem.quantity += payload.quantity;
      existingItem.lineTotal = existingItem.unitPrice * existingItem.quantity;
    } else {
      cart.items.push({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        unitPrice: product.price,
        quantity: payload.quantity,
        currency: product.currency,
        lineTotal: product.price * payload.quantity
      });
    }

    await persistCart(req.user.sub, cart);
    res.status(201).json({
      cart: calculateSummary(cart)
    });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to add item to cart" }
    });
  }
});

router.delete("/items/:productId", authMiddleware, async (req, res) => {
  const cart = await getCart(req.user.sub);
  cart.items = cart.items.filter((item) => item.productId !== req.params.productId);
  await persistCart(req.user.sub, cart);

  res.json({
    cart: calculateSummary(cart)
  });
});

router.delete("/", authMiddleware, async (req, res) => {
  await redis.del(cartKey(req.user.sub));
  res.status(204).send();
});

router.get("/internal/:userId", internalMiddleware, async (req, res) => {
  const cart = calculateSummary(await getCart(req.params.userId));
  res.json({ cart });
});

router.delete("/internal/:userId", internalMiddleware, async (req, res) => {
  await redis.del(cartKey(req.params.userId));
  res.status(204).send();
});

app.use("/cart", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    redis = await createRedisConnection(config.REDIS_URL);
    app.locals.healthChecks = {
      redis: createRedisHealthChecker(redis)
    };
  },
  onShutdown: async () => {
    await redis?.quit();
  }
});
