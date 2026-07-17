import {
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  createPgHealthChecker,
  createRabbitMqHealthChecker
} from "@msep/shared";
import { config } from "./config.js";
import { createRecommendationsRouter } from "./routes/recommendations.js";
import { startOrderConsumer } from "./consumers/order-consumer.js";

// Initialize OTel Telemetry (auto-propagated OTel tracing)
await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);

// Connect to local database (recommendation_db)
const pool = createPgPool({ connectionString: config.DATABASE_URL });

let rabbitMq;

// Mount unified recommendation routes
const recommendationsRouter = createRecommendationsRouter({
  pool,
  embeddingServiceUrl: config.EMBEDDING_SERVICE_URL,
  logger: app.locals.logger
});
app.use("/recommendations", recommendationsRouter);

// Start HTTP Server
await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    // Verify DB connection
    await pool.query("SELECT 1");

    // Connect to RabbitMQ and start consumers
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });

    await startOrderConsumer(rabbitMq, pool, app.locals.logger);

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

export { app, pool };
