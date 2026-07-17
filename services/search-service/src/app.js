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
import { createOpenSearchClient } from "./services/opensearch.js";
import { syncFullCatalog } from "./services/indexer.js";
import { startProductConsumer } from "./consumers/product-consumer.js";
import { createSearchRouter } from "./routes/search.js";

// Initialize OTel Telemetry (OTel tracing is auto-propagated under the hood)
await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);

// Connect to product database (catalog_db) to query existing catalog for bulk sync
const pool = createPgPool({ connectionString: config.PRODUCT_DATABASE_URL });

let rabbitMq;
let openSearchClient;

// OpenSearch client instantiation
openSearchClient = createOpenSearchClient({
  endpoint: config.OPENSEARCH_URL,
  indexName: config.OPENSEARCH_INDEX,
  logger: app.locals.logger
});

// Search routes mounting
const searchRouter = createSearchRouter({
  openSearchClient,
  pool,
  internalServiceToken: config.INTERNAL_SERVICE_TOKEN,
  logger: app.locals.logger
});
app.use("/search", searchRouter);

// Start Server and setup listeners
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

    await startProductConsumer(rabbitMq, openSearchClient, app.locals.logger);

    // 3. Setup index mappings & run initial catalog bulk index
    await openSearchClient.ensureIndex();
    try {
      await syncFullCatalog(pool, openSearchClient, app.locals.logger);
    } catch (syncErr) {
      app.locals.logger.error({
        event: "search.startup_sync.failed",
        message: syncErr.message
      });
    }

    // 4. Register health checkers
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

export { app, pool, openSearchClient };
