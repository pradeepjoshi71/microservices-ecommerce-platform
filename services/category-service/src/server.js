import express from "express";
import {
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

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatCategory(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    parentId: row.parent_id,
    sortOrder: row.sort_order,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const categoryCreateSchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(120).regex(/^[a-z0-9-]+$/, "Slug must be lowercase alphanumeric with hyphens"),
  description: z.string().max(500).optional().nullable(),
  parentId: z.string().uuid().optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).default(0)
});

const categoryUpdateSchema = categoryCreateSchema.partial().extend({
  status: z.enum(["active", "inactive"]).optional()
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /categories
 * Lists all active categories for the tenant. Pass ?parentId=null for roots only.
 */
router.get("/", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const { rootOnly } = req.query;

  try {
    const clauses = ["tenant_id = $1", "status = 'active'"];
    const values = [tenantId];

    if (rootOnly === "true") {
      clauses.push("parent_id IS NULL");
    }

    const result = await pool.query(
      `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at
       FROM categories
       WHERE ${clauses.join(" AND ")}
       ORDER BY sort_order ASC, name ASC`,
      values
    );

    res.json({ categories: result.rows.map(formatCategory) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to list categories" } });
  }
});

/**
 * GET /categories/:id
 * Returns a single category.
 */
router.get("/:id", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at
       FROM categories
       WHERE (id = $1 OR slug = $1) AND tenant_id = $2`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Category not found" } });
      return;
    }

    res.json({ category: formatCategory(result.rows[0]) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch category" } });
  }
});

/**
 * GET /categories/:id/children
 * Returns direct children of a category.
 */
router.get("/:id/children", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at
       FROM categories
       WHERE parent_id = $1 AND tenant_id = $2 AND status = 'active'
       ORDER BY sort_order ASC, name ASC`,
      [req.params.id, tenantId]
    );

    res.json({ children: result.rows.map(formatCategory) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch children" } });
  }
});

/**
 * GET /categories/:id/tree
 * Returns the full subtree rooted at the given category using a recursive CTE.
 */
router.get("/:id/tree", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `
        WITH RECURSIVE subtree AS (
          SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at, 0 AS depth
          FROM categories
          WHERE id = $1 AND tenant_id = $2

          UNION ALL

          SELECT c.id, c.tenant_id, c.name, c.slug, c.description, c.parent_id, c.sort_order, c.status, c.created_at, c.updated_at, s.depth + 1
          FROM categories c
          INNER JOIN subtree s ON c.parent_id = s.id
          WHERE c.tenant_id = $2 AND c.status = 'active'
        )
        SELECT * FROM subtree ORDER BY depth ASC, sort_order ASC
      `,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Category not found" } });
      return;
    }

    res.json({ tree: result.rows.map((r) => ({ ...formatCategory(r), depth: r.depth })) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch category tree" } });
  }
});

/**
 * GET /categories/:id/ancestors
 * Returns the breadcrumb path from root to the given category (exclusive of self's children).
 */
router.get("/:id/ancestors", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `
        WITH RECURSIVE ancestors AS (
          SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at, 0 AS level
          FROM categories
          WHERE id = $1 AND tenant_id = $2

          UNION ALL

          SELECT c.id, c.tenant_id, c.name, c.slug, c.description, c.parent_id, c.sort_order, c.status, c.created_at, c.updated_at, a.level + 1
          FROM categories c
          INNER JOIN ancestors a ON c.id = a.parent_id
          WHERE c.tenant_id = $2
        )
        SELECT * FROM ancestors ORDER BY level DESC
      `,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Category not found" } });
      return;
    }

    res.json({ ancestors: result.rows.map((r) => ({ ...formatCategory(r), level: r.level })) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch ancestors" } });
  }
});

/**
 * POST /categories
 * Creates a new category (admin only).
 */
router.post("/", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = categoryCreateSchema.parse(req.body);

    const result = await pool.query(
      `
        INSERT INTO categories (tenant_id, name, slug, description, parent_id, sort_order)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at
      `,
      [tenantId, payload.name, payload.slug, payload.description ?? null, payload.parentId ?? null, payload.sortOrder]
    );

    res.status(201).json({ category: formatCategory(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    if (error.code === "23505") {
      res.status(409).json({ error: { message: "Category slug already exists for this tenant" } });
      return;
    }
    if (error.code === "23503") {
      res.status(400).json({ error: { message: "Parent category not found" } });
      return;
    }
    logger.error({ event: "category.create.failed", message: error.message });
    res.status(500).json({ error: { message: "Unable to create category" } });
  }
});

/**
 * PUT /categories/:id
 * Updates a category (admin only).
 */
router.put("/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = categoryUpdateSchema.parse(req.body);

    const fields = [];
    const values = [];
    let idx = 1;

    if (payload.name !== undefined) { fields.push(`name = $${idx++}`); values.push(payload.name); }
    if (payload.slug !== undefined) { fields.push(`slug = $${idx++}`); values.push(payload.slug); }
    if (payload.description !== undefined) { fields.push(`description = $${idx++}`); values.push(payload.description); }
    if (payload.parentId !== undefined) { fields.push(`parent_id = $${idx++}`); values.push(payload.parentId); }
    if (payload.sortOrder !== undefined) { fields.push(`sort_order = $${idx++}`); values.push(payload.sortOrder); }
    if (payload.status !== undefined) { fields.push(`status = $${idx++}`); values.push(payload.status); }

    if (fields.length === 0) {
      const existing = await pool.query(
        `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at
         FROM categories WHERE id = $1 AND tenant_id = $2`,
        [req.params.id, tenantId]
      );
      if (existing.rowCount === 0) { res.status(404).json({ error: { message: "Category not found" } }); return; }
      res.json({ category: formatCategory(existing.rows[0]) });
      return;
    }

    fields.push(`updated_at = NOW()`);
    values.push(req.params.id, tenantId);

    const result = await pool.query(
      `UPDATE categories SET ${fields.join(", ")}
       WHERE id = $${idx++} AND tenant_id = $${idx++}
       RETURNING id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at`,
      values
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Category not found" } });
      return;
    }

    res.json({ category: formatCategory(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    if (error.code === "23505") {
      res.status(409).json({ error: { message: "Category slug already exists" } });
      return;
    }
    logger.error({ event: "category.update.failed", message: error.message });
    res.status(500).json({ error: { message: "Unable to update category" } });
  }
});

/**
 * DELETE /categories/:id
 * Deletes a category (admin only). Refuses if children exist.
 */
router.delete("/:id", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    // Check for children before deleting
    const childCheck = await pool.query(
      `SELECT id FROM categories WHERE parent_id = $1 AND tenant_id = $2 LIMIT 1`,
      [req.params.id, tenantId]
    );

    if (childCheck.rowCount > 0) {
      res.status(409).json({ error: { message: "Cannot delete category with existing children" } });
      return;
    }

    const result = await pool.query(
      `DELETE FROM categories WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Category not found" } });
      return;
    }

    res.json({ message: "Category deleted successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to delete category" } });
  }
});

app.use("/categories", router);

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
