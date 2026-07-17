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
import { createEmbeddingsRouter } from "./routes/embeddings.js";
import { startProductConsumer } from "./consumers/product-consumer.js";

// Initialize OTel Telemetry (auto-propagated OTel tracing)
await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);

// Connect to embedding database (embedding_db)
const pool = createPgPool({ connectionString: config.DATABASE_URL });

let rabbitMq;

// Mount embedding routes
const embeddingsRouter = createEmbeddingsRouter(pool);
app.use("/embeddings", embeddingsRouter);

// Start HTTP Server
await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    // 1. Verify DB connection
    await pool.query("SELECT 1");

    // 2. Connect to RabbitMQ and start consumers
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });

    await startProductConsumer(rabbitMq, pool, app.locals.logger);

    // 3. Register health checkers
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
