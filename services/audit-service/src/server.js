import express from "express";
import {
  createPgPool,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  withRequestContext,
  createPgHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { startAuditConsumer } from "./consumers/index.js";

await initializeTelemetry(config.SERVICE_NAME);
let rabbitMq;

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();

const auditEventSchema = z.object({
  tenantId: z.string().uuid().optional().nullable(),
  eventType: z.string().min(2),
  actorId: z.string().optional().nullable(),
  actorEmail: z.string().email().optional().nullable(),
  action: z.string().min(2),
  status: z.string().min(2),
  payload: z.record(z.any()).optional().nullable()
});

router.post("/events", async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  try {
    const payload = auditEventSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO audit_events (tenant_id, event_type, actor_id, actor_email, action, status, payload)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, tenant_id, event_type, actor_id, actor_email, action, status, payload, created_at
      `,
      [
        payload.tenantId || null,
        payload.eventType,
        payload.actorId || null,
        payload.actorEmail || null,
        payload.action,
        payload.status,
        payload.payload ? JSON.stringify(payload.payload) : null
      ]
    );

    res.status(201).json({ event: result.rows[0] });
  } catch (error) {
    logger.error({
      event: "audit.log.failed",
      message: error.message
    });

    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to log audit event" }
    });
  }
});

router.get("/events", async (req, res) => {
  try {
    const { tenant_id, event_type, actor_id, status, startDate, endDate } = req.query;

    const clauses = [];
    const values = [];
    let idx = 1;

    if (tenant_id) {
      clauses.push(`tenant_id = $${idx++}`);
      values.push(tenant_id);
    }
    if (event_type) {
      clauses.push(`event_type = $${idx++}`);
      values.push(event_type);
    }
    if (actor_id) {
      clauses.push(`actor_id = $${idx++}`);
      values.push(actor_id);
    }
    if (status) {
      clauses.push(`status = $${idx++}`);
      values.push(status);
    }
    if (startDate) {
      clauses.push(`created_at >= $${idx++}`);
      values.push(new Date(startDate));
    }
    if (endDate) {
      clauses.push(`created_at <= $${idx++}`);
      values.push(new Date(endDate));
    }

    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const queryStr = `
      SELECT id, tenant_id as "tenantId", event_type as "eventType", actor_id as "actorId", actor_email as "actorEmail", action, status, payload, created_at as "createdAt"
      FROM audit_events
      ${whereClause}
      ORDER BY created_at DESC
    `;

    const result = await pool.query(queryStr, values);
    res.json({ events: result.rows });
  } catch (error) {
    res.status(500).json({
      error: { message: error.message || "Unable to query audit events" }
    });
  }
});

app.use("/audit", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    app.locals.healthChecks = {
      db: createPgHealthChecker(pool)
    };
    rabbitMq = await startAuditConsumer(pool, app.locals.logger);
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});

export { app, pool };
