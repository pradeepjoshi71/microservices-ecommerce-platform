import {
  createRedisConnection,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  createRedisHealthChecker,
  authenticateRequest
} from "@msep/shared";
import { config } from "./config.js";
import { createAiRateLimiter } from "./middleware/rate-limit.js";
import { createAiRouter } from "./routes/ai.js";

// Initialize OTel Telemetry (auto-propagated OTel tracing)
await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);

let redis;

// Connect to Redis for tracking rate limit windows
redis = await createRedisConnection(config.REDIS_URL);

// Authenticate JWT tokens (retrieved from header: Authorization: Bearer <jwt>)
// Populate req.user containing sub, roles, tenant_id etc.
const authMiddleware = authenticateRequest(config.JWT_SECRET);

// Rate limiter for AI traffic (isolated namespace: rate-limit:ai)
const rateLimitMiddleware = createAiRateLimiter({
  redis,
  limit: config.RATE_LIMIT_AI_PER_MINUTE,
  logger: app.locals.logger
});

// AI Routes
const aiRouter = createAiRouter();

// Apply auth and rate-limiting to all AI paths
app.use("/ai", authMiddleware, rateLimitMiddleware, aiRouter);

// Start HTTP Server
await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    // Verify Redis connection
    await redis.ping();
    app.locals.healthChecks = {
      redis: createRedisHealthChecker(redis)
    };
  },
  onShutdown: async () => {
    await redis?.quit();
  }
});

export { app, redis };
