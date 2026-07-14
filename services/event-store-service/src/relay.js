import {
  createPgPool,
  createRabbitMqClient,
  createLogger,
  initializeTelemetry,
  withRetry
} from "@msep/shared";
import { config } from "./config.js";

const logger = createLogger(config.SERVICE_NAME);
await initializeTelemetry(config.SERVICE_NAME);

let rabbitMq;
const pools = {};
let running = true;

export function setRabbitMq(client) {
  rabbitMq = client;
}

// Initialize Pools
for (const [name, dbUrl] of Object.entries(config.dbSources)) {
  logger.info({ event: "db.pool.created", db: name });
  pools[name] = createPgPool({ connectionString: dbUrl });
}

async function relayDbEvents(dbName, pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Fetch batch of unpublished events using SKIP LOCKED for safe concurrent scaling
    const result = await client.query(
      `
        SELECT id, aggregate_type, aggregate_id, event_type, payload, tenant_id
        FROM outbox_events
        WHERE published = false
        ORDER BY created_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
      `,
      [config.BATCH_SIZE]
    );

    if (result.rowCount === 0) {
      await client.query("COMMIT");
      return 0;
    }

    logger.info({ event: "outbox.processing", db: dbName, count: result.rowCount });

    for (const row of result.rows) {
      // Publish to RabbitMQ. If mock Redis broker is active under the hood, it transparently routes there.
      // routingKey = event_type
      await rabbitMq.publish(row.event_type, row.payload, {
        "x-tenant-id": row.tenant_id,
        "x-aggregate-type": row.aggregate_type,
        "x-aggregate-id": row.aggregate_id
      });

      // Mark as published in same transaction
      await client.query(
        `
          UPDATE outbox_events
          SET published = true, published_at = NOW()
          WHERE id = $1
        `,
        [row.id]
      );
    }

    await client.query("COMMIT");
    return result.rowCount;
  } catch (error) {
    await client.query("ROLLBACK");
    logger.error({ event: "outbox.relay.failed", db: dbName, message: error.message });
    throw error;
  } finally {
    client.release();
  }
}

async function runRelayLoop() {
  while (running) {
    let processedAny = false;
    for (const [name, pool] of Object.entries(pools)) {
      if (!running) break;
      try {
        const count = await relayDbEvents(name, pool);
        if (count > 0) processedAny = true;
      } catch (error) {
        // Log and continue to next DB or next tick
      }
    }

    // Sleep before next check
    const sleepTime = processedAny ? 50 : config.POLL_INTERVAL_MS;
    await new Promise((resolve) => setTimeout(resolve, sleepTime));
  }
}

async function start() {
  try {
    // Connect to RabbitMQ (with retry)
    rabbitMq = await withRetry(() => createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger
    }), { retries: 5, baseDelayMs: 1000 });

    logger.info({ event: "rabbitmq.connected" });

    // Start polling loop
    logger.info({ event: "relay.loop.started" });
    runRelayLoop();
  } catch (error) {
    logger.error({ event: "relay.startup.failed", message: error.message });
    process.exit(1);
  }
}

async function shutdown() {
  logger.info({ event: "relay.shutdown.requested" });
  running = false;
  
  // Wait a moment for current tick to finish
  await new Promise((resolve) => setTimeout(resolve, 1000));

  try {
    if (rabbitMq) await rabbitMq.close();
    for (const [name, pool] of Object.entries(pools)) {
      await pool.end();
      logger.info({ event: "db.pool.closed", db: name });
    }
    logger.info({ event: "relay.shutdown.completed" });
    process.exit(0);
  } catch (error) {
    logger.error({ event: "relay.shutdown.error", message: error.message });
    process.exit(1);
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Export for testability or start directly if run as main
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"))) {
  start();
}

export { relayDbEvents, pools, rabbitMq };
