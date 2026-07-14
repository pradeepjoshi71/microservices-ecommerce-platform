import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);

// ─── Schemas ────────────────────────────────────────────────────────────────

const profileUpdateSchema = z.object({
  displayName: z.string().min(1).max(120).optional(),
  avatarUrl: z.string().url().optional().nullable(),
  bio: z.string().max(500).optional().nullable()
});

const addressCreateSchema = z.object({
  label: z.string().min(1).max(50).default("home"),
  line1: z.string().min(1),
  line2: z.string().optional().nullable(),
  city: z.string().min(1),
  state: z.string().min(1),
  postalCode: z.string().min(1),
  country: z.string().length(2).default("IN"),
  isDefault: z.boolean().default(false)
});

const addressUpdateSchema = addressCreateSchema.partial();

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatProfile(row) {
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function formatAddress(row) {
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id,
    label: row.label,
    line1: row.line1,
    line2: row.line2,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    country: row.country,
    isDefault: row.is_default,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Profile Routes ──────────────────────────────────────────────────────────

/**
 * GET /users/profiles/me
 * Returns the authenticated user's profile (upserts a blank one if missing).
 */
router.get("/profiles/me", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `
        INSERT INTO user_profiles (user_id, tenant_id)
        VALUES ($1, $2)
        ON CONFLICT (user_id, tenant_id) DO UPDATE
          SET updated_at = user_profiles.updated_at
        RETURNING id, user_id, tenant_id, display_name, avatar_url, bio, created_at, updated_at
      `,
      [userId, tenantId]
    );

    res.json({ profile: formatProfile(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch profile" } });
  }
});

/**
 * PUT /users/profiles/me
 * Updates the authenticated user's profile fields.
 */
router.put("/profiles/me", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const payload = profileUpdateSchema.parse(req.body);

    // Build dynamic SET clause
    const fields = [];
    const values = [];
    let idx = 1;

    if (payload.displayName !== undefined) {
      fields.push(`display_name = $${idx++}`);
      values.push(payload.displayName);
    }
    if (payload.avatarUrl !== undefined) {
      fields.push(`avatar_url = $${idx++}`);
      values.push(payload.avatarUrl);
    }
    if (payload.bio !== undefined) {
      fields.push(`bio = $${idx++}`);
      values.push(payload.bio);
    }

    if (fields.length === 0) {
      // Nothing to update — return existing profile
      const existing = await pool.query(
        `SELECT id, user_id, tenant_id, display_name, avatar_url, bio, created_at, updated_at
         FROM user_profiles WHERE user_id = $1 AND tenant_id = $2`,
        [userId, tenantId]
      );
      const row = existing.rows[0];
      if (!row) {
        res.status(404).json({ error: { message: "Profile not found" } });
        return;
      }
      res.json({ profile: formatProfile(row) });
      return;
    }

    fields.push(`updated_at = NOW()`);
    values.push(userId, tenantId);

    const result = await pool.query(
      `
        UPDATE user_profiles
        SET ${fields.join(", ")}
        WHERE user_id = $${idx++} AND tenant_id = $${idx++}
        RETURNING id, user_id, tenant_id, display_name, avatar_url, bio, created_at, updated_at
      `,
      values
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Profile not found" } });
      return;
    }

    res.json({ profile: formatProfile(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    logger.error({ event: "profile.update.failed", message: error.message });
    res.status(500).json({ error: { message: "Unable to update profile" } });
  }
});

// ─── Address Routes ──────────────────────────────────────────────────────────

/**
 * GET /users/addresses
 * Lists all addresses for the authenticated user within the tenant.
 */
router.get("/addresses", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `
        SELECT id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at
        FROM addresses
        WHERE user_id = $1 AND tenant_id = $2
        ORDER BY is_default DESC, created_at ASC
      `,
      [userId, tenantId]
    );

    res.json({ addresses: result.rows.map(formatAddress) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch addresses" } });
  }
});

/**
 * POST /users/addresses
 * Creates a new address. If isDefault=true, clears existing defaults first.
 */
router.post("/addresses", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const client = await pool.connect();

  try {
    const payload = addressCreateSchema.parse(req.body);

    await client.query("BEGIN");

    if (payload.isDefault) {
      await client.query(
        `UPDATE addresses SET is_default = FALSE WHERE user_id = $1 AND tenant_id = $2`,
        [userId, tenantId]
      );
    }

    const result = await client.query(
      `
        INSERT INTO addresses (user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at
      `,
      [userId, tenantId, payload.label, payload.line1, payload.line2 ?? null, payload.city, payload.state, payload.postalCode, payload.country, payload.isDefault]
    );

    await client.query("COMMIT");
    res.status(201).json({ address: formatAddress(result.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to create address" } });
  } finally {
    client.release();
  }
});

/**
 * PUT /users/addresses/:id
 * Updates an address (must belong to the authenticated user in this tenant).
 */
router.put("/addresses/:id", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const client = await pool.connect();

  try {
    const payload = addressUpdateSchema.parse(req.body);

    // Check ownership
    const check = await client.query(
      `SELECT id FROM addresses WHERE id = $1 AND user_id = $2 AND tenant_id = $3`,
      [req.params.id, userId, tenantId]
    );
    if (check.rowCount === 0) {
      res.status(404).json({ error: { message: "Address not found" } });
      return;
    }

    const fields = [];
    const values = [];
    let idx = 1;

    if (payload.label !== undefined) { fields.push(`label = $${idx++}`); values.push(payload.label); }
    if (payload.line1 !== undefined) { fields.push(`line1 = $${idx++}`); values.push(payload.line1); }
    if (payload.line2 !== undefined) { fields.push(`line2 = $${idx++}`); values.push(payload.line2); }
    if (payload.city !== undefined) { fields.push(`city = $${idx++}`); values.push(payload.city); }
    if (payload.state !== undefined) { fields.push(`state = $${idx++}`); values.push(payload.state); }
    if (payload.postalCode !== undefined) { fields.push(`postal_code = $${idx++}`); values.push(payload.postalCode); }
    if (payload.country !== undefined) { fields.push(`country = $${idx++}`); values.push(payload.country); }

    await client.query("BEGIN");

    if (payload.isDefault === true) {
      await client.query(
        `UPDATE addresses SET is_default = FALSE WHERE user_id = $1 AND tenant_id = $2`,
        [userId, tenantId]
      );
      fields.push(`is_default = $${idx++}`);
      values.push(true);
    }

    if (fields.length === 0) {
      await client.query("ROLLBACK");
      const existing = await pool.query(
        `SELECT id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at
         FROM addresses WHERE id = $1`,
        [req.params.id]
      );
      res.json({ address: formatAddress(existing.rows[0]) });
      return;
    }

    fields.push(`updated_at = NOW()`);
    values.push(req.params.id);

    const result = await client.query(
      `
        UPDATE addresses SET ${fields.join(", ")}
        WHERE id = $${idx}
        RETURNING id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at
      `,
      values
    );

    await client.query("COMMIT");
    res.json({ address: formatAddress(result.rows[0]) });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to update address" } });
  } finally {
    client.release();
  }
});

/**
 * DELETE /users/addresses/:id
 * Deletes an address (must belong to the authenticated user in this tenant).
 */
router.delete("/addresses/:id", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `DELETE FROM addresses WHERE id = $1 AND user_id = $2 AND tenant_id = $3 RETURNING id`,
      [req.params.id, userId, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Address not found" } });
      return;
    }

    res.json({ message: "Address deleted successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to delete address" } });
  }
});

/**
 * PATCH /users/addresses/:id/default
 * Sets an address as the default, clearing any existing default.
 */
router.patch("/addresses/:id/default", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;
  const client = await pool.connect();

  try {
    const check = await client.query(
      `SELECT id FROM addresses WHERE id = $1 AND user_id = $2 AND tenant_id = $3`,
      [req.params.id, userId, tenantId]
    );
    if (check.rowCount === 0) {
      res.status(404).json({ error: { message: "Address not found" } });
      return;
    }

    await client.query("BEGIN");
    await client.query(
      `UPDATE addresses SET is_default = FALSE WHERE user_id = $1 AND tenant_id = $2`,
      [userId, tenantId]
    );
    const result = await client.query(
      `
        UPDATE addresses SET is_default = TRUE, updated_at = NOW()
        WHERE id = $1
        RETURNING id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at
      `,
      [req.params.id]
    );
    await client.query("COMMIT");

    res.json({ address: formatAddress(result.rows[0]) });
  } catch (_error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: { message: "Unable to set default address" } });
  } finally {
    client.release();
  }
});

app.use("/users", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
  },
  onShutdown: async () => {
    await pool.end();
  }
});

export { app, pool };
