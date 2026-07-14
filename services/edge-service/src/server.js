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

  // Key by tenant + seller context when available; fall back to IP for unauthenticated traffic.
  // This ensures rate limits are enforced per seller (or per tenant when seller is absent),
  // not shared across all sellers on the same IP.
  const tenantId = req.headers["x-tenant-id"] || null;
  const sellerId = req.headers["x-seller-id"] || null;
  const scopeKey = tenantId
    ? `${tenantId}:${sellerId || "none"}`
    : req.ip;
  const minute = new Date().toISOString().slice(0, 16);
  const key = `rate-limit:${scopeKey}:${minute}`;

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
      notifications: "/api/notifications",
      users: "/api/users",
      categories: "/api/categories",
      sellers: "/api/sellers",
      pricing: "/api/pricing",
      tax: "/api/tax",
      coupons: "/api/coupons",
      wallets: "/api/wallets",
      commissions: "/api/commissions",
      wishlists: "/api/wishlists",
      reviews: "/api/reviews",
      loyalty: "/api/loyalty"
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
proxyRoute("/api/users", config.USER_SERVICE_URL, "/users");
proxyRoute("/api/categories", config.CATEGORY_SERVICE_URL, "/categories");
proxyRoute("/api/sellers", config.SELLER_SERVICE_URL, "/sellers");
proxyRoute("/api/pricing", config.PRICING_SERVICE_URL, "/pricing");
proxyRoute("/api/tax", config.TAX_SERVICE_URL, "/tax");
proxyRoute("/api/coupons", config.COUPON_SERVICE_URL, "/coupons");
proxyRoute("/api/wallets", config.WALLET_SERVICE_URL, "/wallets");
proxyRoute("/api/commissions", config.COMMISSION_SERVICE_URL, "/commissions");
proxyRoute("/api/wishlists", config.WISHLIST_SERVICE_URL, "/wishlists");
proxyRoute("/api/reviews", config.REVIEW_SERVICE_URL, "/reviews");
proxyRoute("/api/loyalty", config.LOYALTY_SERVICE_URL, "/loyalty");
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
