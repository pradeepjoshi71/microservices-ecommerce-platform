import express from "express";
import {
  createPgPool,
  createServiceApp,
  createServiceClient,
  initializeTelemetry,
  startHttpServer,
  withRequestContext,
  createPgHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();

const auditClient = createServiceClient({ baseURL: config.AUDIT_SERVICE_URL });

async function emitAuditEvent({ tenantId, eventType, action, actorId, actorEmail, status, payload }) {
  try {
    await auditClient.post("/audit/events", {
      tenantId,
      eventType,
      action,
      actorId,
      actorEmail,
      status,
      payload
    });
  } catch (error) {
    app.locals.logger.error({
      event: "audit.emission.failed",
      eventType,
      message: error.message
    });
  }
}

const tenantCreateSchema = z.object({
  name: z.string().min(2),
  slug: z.string().min(2)
});

const tenantUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  status: z.enum(["active", "suspended"]).optional()
});

router.post("/", async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  try {
    const payload = tenantCreateSchema.parse(req.body);
    const result = await pool.query(
      `
        INSERT INTO tenants (name, slug)
        VALUES ($1, $2)
        RETURNING id, name, slug, status, created_at, updated_at
      `,
      [payload.name, payload.slug.toLowerCase()]
    );

    const tenant = result.rows[0];

    // Emit audit event
    await emitAuditEvent({
      tenantId: tenant.id,
      eventType: "tenant.created",
      action: "create",
      actorId: req.user?.sub || null,
      actorEmail: req.user?.email || null,
      status: "success",
      payload: { name: tenant.name, slug: tenant.slug }
    });

    res.status(201).json({ tenant });
  } catch (error) {
    logger.error({
      event: "tenant.create.failed",
      message: error.message
    });

    if (error.code === "23505") {
      res.status(409).json({
        error: { message: "Tenant slug already exists" }
      });
      return;
    }

    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to create tenant" }
    });
  }
});

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT id, name, slug, status, created_at, updated_at
        FROM tenants
        ORDER BY created_at DESC
      `
    );
    res.json({ tenants: result.rows });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch tenants" }
    });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT id, name, slug, status, created_at, updated_at
        FROM tenants
        WHERE id = $1 OR slug = $1
      `,
      [req.params.id]
    );

    if (result.rowCount === 0) {
      res.status(404).json({
        error: { message: "Tenant not found" }
      });
      return;
    }

    res.json({ tenant: result.rows[0] });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch tenant" }
    });
  }
});

router.put("/:id", async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  try {
    const payload = tenantUpdateSchema.parse(req.body);

    const checkResult = await pool.query(
      "SELECT id, name, slug, status FROM tenants WHERE id = $1",
      [req.params.id]
    );

    if (checkResult.rowCount === 0) {
      res.status(404).json({
        error: { message: "Tenant not found" }
      });
      return;
    }

    const currentTenant = checkResult.rows[0];

    const updatedFields = [];
    const values = [];
    let idx = 1;

    if (payload.name !== undefined) {
      updatedFields.push(`name = $${idx++}`);
      values.push(payload.name);
    }
    if (payload.status !== undefined) {
      updatedFields.push(`status = $${idx++}`);
      values.push(payload.status);
    }

    if (updatedFields.length === 0) {
      res.json({ tenant: currentTenant });
      return;
    }

    values.push(req.params.id);
    const queryStr = `
      UPDATE tenants
      SET ${updatedFields.join(", ")}, updated_at = NOW()
      WHERE id = $${idx}
      RETURNING id, name, slug, status, created_at, updated_at
    `;

    const result = await pool.query(queryStr, values);
    const tenant = result.rows[0];

    // Emit audit event
    await emitAuditEvent({
      tenantId: tenant.id,
      eventType: "tenant.updated",
      action: "update",
      actorId: req.user?.sub || null,
      actorEmail: req.user?.email || null,
      status: "success",
      payload: { before: currentTenant, after: tenant }
    });

    res.json({ tenant });
  } catch (error) {
    logger.error({
      event: "tenant.update.failed",
      message: error.message
    });

    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to update tenant" }
    });
  }
});

router.delete("/:id", async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  try {
    const checkResult = await pool.query(
      "SELECT id, name, slug FROM tenants WHERE id = $1",
      [req.params.id]
    );

    if (checkResult.rowCount === 0) {
      res.status(404).json({
        error: { message: "Tenant not found" }
      });
      return;
    }

    const currentTenant = checkResult.rows[0];

    await pool.query("DELETE FROM tenants WHERE id = $1", [req.params.id]);

    // Emit audit event
    await emitAuditEvent({
      tenantId: currentTenant.id,
      eventType: "tenant.deleted",
      action: "delete",
      actorId: req.user?.sub || null,
      actorEmail: req.user?.email || null,
      status: "success",
      payload: { deletedTenant: currentTenant }
    });

    res.json({ message: "Tenant deleted successfully" });
  } catch (error) {
    logger.error({
      event: "tenant.delete.failed",
      message: error.message
    });
    res.status(500).json({
      error: { message: "Unable to delete tenant" }
    });
  }
});

app.use("/tenants", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    app.locals.healthChecks = {
      db: createPgHealthChecker(pool)
    };
  },
  onShutdown: async () => {
    await pool.end();
  }
});

export { app, pool };
