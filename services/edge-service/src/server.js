import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";
import {
  createRedisConnection,
  createServiceApp,
  initializeTelemetry,
  startHttpServer
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
let redis;

async function rateLimit(req, res, next) {
  if (!redis || !req.path.startsWith("/api")) {
    next();
    return;
  }

  const key = `rate-limit:${req.ip}:${new Date().toISOString().slice(0, 16)}`;
  const current = await redis.incr(key);

  if (current === 1) {
    await redis.expire(key, 60);
  }

  if (current > config.RATE_LIMIT_PER_MINUTE) {
    res.status(429).json({
      error: { message: "Rate limit exceeded. Try again shortly." }
    });
    return;
  }

  next();
}

function proxyRoute(path, target, rewriteTo) {
  app.use(
    createProxyMiddleware({
      target,
      changeOrigin: true,
      proxyTimeout: 5000,
      pathFilter: path,
      pathRewrite: {
        [`^${path}`]: rewriteTo
      },
      on: {
        proxyReq: fixRequestBody
      }
    })
  );
}
app.get("/", (_req, res) => {
  res.json({
    platform: "microservices-ecommerce-platform",
    routes: {
      auth: "/api/auth",
      products: "/api/products",
      cart: "/api/cart",
      orders: "/api/orders",
      inventory: "/api/inventory",
      notifications: "/api/notifications"
    }
  });
});

app.use(rateLimit);

proxyRoute("/api/auth", config.AUTH_SERVICE_URL, "/auth");
proxyRoute("/api/products", config.PRODUCT_SERVICE_URL, "/products");
proxyRoute("/api/cart", config.CART_SERVICE_URL, "/cart");
proxyRoute("/api/orders", config.ORDER_SERVICE_URL, "/orders");
proxyRoute("/api/inventory", config.INVENTORY_SERVICE_URL, "/inventory");
proxyRoute("/api/notifications", config.NOTIFICATION_SERVICE_URL, "/notifications");
proxyRoute("/api/admin/products", config.PRODUCT_SERVICE_URL, "/products/admin/products");
proxyRoute("/api/admin/inventory", config.INVENTORY_SERVICE_URL, "/inventory/admin/inventory");

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    redis = await createRedisConnection(config.REDIS_URL);
  },
  onShutdown: async () => {
    await redis?.quit();
  }
});
