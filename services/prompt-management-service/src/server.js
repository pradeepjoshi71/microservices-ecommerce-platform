import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createServiceApp,
  tenantContextMiddleware,
  requireTenant
} from "@msep/shared";
import { config } from "./config.js";
import {
  createPromptSchema,
  updatePromptSchema,
  createVersionSchema,
  extractVariables
} from "./validation.js";
import { requireRoles } from "./middleware/rbac.js";

export function createApp(dbPool) {
  const app = createServiceApp({ serviceName: "prompt-management-service" });

  const authMiddleware = authenticateRequest(config.jwtSecret);

  app.use(tenantContextMiddleware);

  const router = express.Router();

  // ─── POST /api/v1/prompts (Create Prompt Template) ─────────────────────────
  router.post("/", authMiddleware, requireTenant, requireRoles(["admin", "editor"]), async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const body = createPromptSchema.parse(req.body);

      // Check unique constraint for (tenant_id, name)
      const existing = await dbPool.query(
        "SELECT id FROM prompt_templates WHERE tenant_id = $1 AND name = $2",
        [tenantId, body.name]
      );
      if (existing.rows && existing.rows.length > 0) {
        res.status(409).json({
          error: { message: "Prompt template with this name already exists for this tenant" }
        });
        return;
      }

      // Insert template
      const templateRes = await dbPool.query(
        `INSERT INTO prompt_templates (tenant_id, name, description, version)
         VALUES ($1, $2, $3, 1)
         RETURNING *`,
        [tenantId, body.name, body.description || null]
      );
      const template = templateRes.rows[0];

      let initialVersion = null;
      if (body.content) {
        const extractedVars = extractVariables(body.content);
        const inputVars = Array.from(new Set([...(body.input_variables || []), ...extractedVars]));

        const versionRes = await dbPool.query(
          `INSERT INTO prompt_versions (tenant_id, template_id, version_number, content, input_variables, metadata, is_active, created_by)
           VALUES ($1, $2, 1, $3, $4, $5, true, $6)
           RETURNING *`,
          [
            tenantId,
            template.id,
            body.content,
            JSON.stringify(inputVars),
            JSON.stringify(body.metadata || {}),
            req.user?.sub || null
          ]
        );
        initialVersion = versionRes.rows[0];

        // Update template active_version_id
        await dbPool.query(
          "UPDATE prompt_templates SET active_version_id = $1 WHERE id = $2 AND tenant_id = $3",
          [initialVersion.id, template.id, tenantId]
        );
        template.active_version_id = initialVersion.id;
      }

      res.status(201).json({
        ...template,
        active_version: initialVersion
      });
    } catch (err) {
      next(err);
    }
  });

  // ─── GET /api/v1/prompts (List Prompt Templates) ───────────────────────────
  router.get("/", authMiddleware, requireTenant, async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const page = parseInt(req.query.page || "1", 10);
      const limit = parseInt(req.query.limit || "20", 10);
      const search = req.query.search ? `%${req.query.search}%` : null;
      const offset = (page - 1) * limit;

      let query = "SELECT * FROM prompt_templates WHERE tenant_id = $1";
      let countQuery = "SELECT COUNT(*) as total FROM prompt_templates WHERE tenant_id = $1";
      const params = [tenantId];
      const countParams = [tenantId];

      if (search) {
        query += " AND (name ILIKE $2 OR description ILIKE $2)";
        countQuery += " AND (name ILIKE $2 OR description ILIKE $2)";
        params.push(search);
        countParams.push(search);
      }

      query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
      params.push(limit, offset);

      const [listRes, countRes] = await Promise.all([
        dbPool.query(query, params),
        dbPool.query(countQuery, countParams)
      ]);

      const total = parseInt(countRes.rows[0]?.total || "0", 10);

      res.json({
        data: listRes.rows,
        total,
        page,
        limit
      });
    } catch (err) {
      next(err);
    }
  });

  // ─── GET /api/v1/prompts/resolve/:key (Resolve Active Version by Template Key) ─
  const resolveActiveKeyHandler = async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const key = req.params.key;

      const templateRes = await dbPool.query(
        "SELECT * FROM prompt_templates WHERE tenant_id = $1 AND name = $2",
        [tenantId, key]
      );

      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: `Prompt template with key '${key}' not found` }
        });
        return;
      }

      const template = templateRes.rows[0];
      if (!template.active_version_id) {
        res.status(404).json({
          error: { message: `No active version found for prompt template '${key}'` }
        });
        return;
      }

      const versionRes = await dbPool.query(
        "SELECT * FROM prompt_versions WHERE id = $1 AND tenant_id = $2",
        [template.active_version_id, tenantId]
      );

      if (versionRes.rows.length === 0) {
        res.status(404).json({
          error: { message: `Active version record not found for prompt template '${key}'` }
        });
        return;
      }

      res.json({
        template,
        active_version: versionRes.rows[0]
      });
    } catch (err) {
      next(err);
    }
  };

  router.get("/resolve/:key", authMiddleware, requireTenant, resolveActiveKeyHandler);
  router.get("/key/:key/active", authMiddleware, requireTenant, resolveActiveKeyHandler);

  // ─── GET /api/v1/prompts/:id (Get Prompt Template by ID) ───────────────────
  router.get("/:id", authMiddleware, requireTenant, async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const templateRes = await dbPool.query(
        "SELECT * FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      const template = templateRes.rows[0];
      let activeVersion = null;

      if (template.active_version_id) {
        const verRes = await dbPool.query(
          "SELECT * FROM prompt_versions WHERE id = $1 AND tenant_id = $2",
          [template.active_version_id, tenantId]
        );
        if (verRes.rows.length > 0) {
          activeVersion = verRes.rows[0];
        }
      }

      res.json({
        ...template,
        active_version: activeVersion
      });
    } catch (err) {
      next(err);
    }
  });

  // ─── PUT /api/v1/prompts/:id (Update Prompt Template with Optimistic Locking)
  router.put("/:id", authMiddleware, requireTenant, requireRoles(["admin", "editor"]), async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;
      const body = updatePromptSchema.parse(req.body);

      // Check if template exists
      const checkRes = await dbPool.query(
        "SELECT * FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (checkRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      const currentTemplate = checkRes.rows[0];

      // Verify optimistic locking
      if (currentTemplate.version !== body.version) {
        res.status(409).json({
          error: {
            message: `Version conflict: template version is ${currentTemplate.version}, but provided version is ${body.version}`,
            code: "VERSION_CONFLICT"
          }
        });
        return;
      }

      const name = body.name !== undefined ? body.name : currentTemplate.name;
      const description = body.description !== undefined ? body.description : currentTemplate.description;

      const updateRes = await dbPool.query(
        `UPDATE prompt_templates
         SET name = $1, description = $2, version = version + 1, updated_at = NOW()
         WHERE id = $3 AND tenant_id = $4 AND version = $5
         RETURNING *`,
        [name, description, id, tenantId, body.version]
      );

      if (updateRes.rows.length === 0) {
        res.status(409).json({
          error: {
            message: "Version conflict: template has been modified by another request",
            code: "VERSION_CONFLICT"
          }
        });
        return;
      }

      res.json(updateRes.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // ─── DELETE /api/v1/prompts/:id (Delete Prompt Template) ──────────────────
  router.delete("/:id", authMiddleware, requireTenant, requireRoles(["admin", "editor"]), async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const delRes = await dbPool.query(
        "DELETE FROM prompt_templates WHERE id = $1 AND tenant_id = $2 RETURNING id",
        [id, tenantId]
      );

      if (delRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      res.json({ success: true, message: "Prompt template deleted" });
    } catch (err) {
      next(err);
    }
  });

  // ─── GET /api/v1/prompts/:id/active (Get Active Version) ───────────────────
  router.get("/:id/active", authMiddleware, requireTenant, async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const templateRes = await dbPool.query(
        "SELECT active_version_id FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      const activeVersionId = templateRes.rows[0].active_version_id;
      if (!activeVersionId) {
        res.status(404).json({
          error: { message: "No active version found for prompt template" }
        });
        return;
      }

      const versionRes = await dbPool.query(
        "SELECT * FROM prompt_versions WHERE id = $1 AND tenant_id = $2",
        [activeVersionId, tenantId]
      );

      if (versionRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Active version record not found" }
        });
        return;
      }

      res.json(versionRes.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // ─── POST /api/v1/prompts/:id/versions (Create Prompt Version) ─────────────
  router.post("/:id/versions", authMiddleware, requireTenant, requireRoles(["admin", "editor"]), async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;
      const body = createVersionSchema.parse(req.body);

      // Verify template exists
      const templateRes = await dbPool.query(
        "SELECT id FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      // Get highest version number for this template
      const maxVerRes = await dbPool.query(
        "SELECT COALESCE(MAX(version_number), 0) as max_ver FROM prompt_versions WHERE template_id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      const nextVersionNumber = parseInt(maxVerRes.rows[0].max_ver, 10) + 1;

      // Extract variables
      const extractedVars = extractVariables(body.content);
      const inputVars = Array.from(new Set([...(body.input_variables || []), ...extractedVars]));

      const versionRes = await dbPool.query(
        `INSERT INTO prompt_versions (tenant_id, template_id, version_number, content, input_variables, metadata, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, false, $7)
         RETURNING *`,
        [
          tenantId,
          id,
          nextVersionNumber,
          body.content,
          JSON.stringify(inputVars),
          JSON.stringify(body.metadata || {}),
          req.user?.sub || null
        ]
      );

      res.status(201).json(versionRes.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // ─── GET /api/v1/prompts/:id/versions (List Version History) ──────────────
  router.get("/:id/versions", authMiddleware, requireTenant, async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const templateRes = await dbPool.query(
        "SELECT id FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      const versionsRes = await dbPool.query(
        "SELECT * FROM prompt_versions WHERE template_id = $1 AND tenant_id = $2 ORDER BY version_number DESC",
        [id, tenantId]
      );

      res.json(versionsRes.rows);
    } catch (err) {
      next(err);
    }
  });

  // ─── GET /api/v1/prompts/:id/versions/:versionId (Get Version by ID) ──────
  router.get("/:id/versions/:versionId", authMiddleware, requireTenant, async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id, versionId } = req.params;

      const templateRes = await dbPool.query(
        "SELECT id FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      const versionRes = await dbPool.query(
        "SELECT * FROM prompt_versions WHERE id = $1 AND template_id = $2 AND tenant_id = $3",
        [versionId, id, tenantId]
      );

      if (versionRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt version not found" }
        });
        return;
      }

      res.json(versionRes.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // ─── POST /api/v1/prompts/:id/versions/:versionId/activate (Activate Version)
  router.post("/:id/versions/:versionId/activate", authMiddleware, requireTenant, requireRoles(["admin", "editor"]), async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id, versionId } = req.params;

      // Verify template
      const templateRes = await dbPool.query(
        "SELECT id FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );
      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      // Verify version
      const verCheck = await dbPool.query(
        "SELECT * FROM prompt_versions WHERE id = $1 AND template_id = $2 AND tenant_id = $3",
        [versionId, id, tenantId]
      );
      if (verCheck.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt version not found" }
        });
        return;
      }

      // Deactivate all versions for this template
      await dbPool.query(
        "UPDATE prompt_versions SET is_active = false WHERE template_id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      // Activate specified version
      const activatedVer = await dbPool.query(
        "UPDATE prompt_versions SET is_active = true WHERE id = $1 AND tenant_id = $2 RETURNING *",
        [versionId, tenantId]
      );

      // Update prompt_templates active_version_id
      await dbPool.query(
        "UPDATE prompt_templates SET active_version_id = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3",
        [versionId, id, tenantId]
      );

      res.json({
        message: "Version activated successfully",
        version: activatedVer.rows[0]
      });
    } catch (err) {
      next(err);
    }
  });

  // ─── POST /api/v1/prompts/:id/versions/:versionId/deactivate (Deactivate Version)
  router.post("/:id/versions/:versionId/deactivate", authMiddleware, requireTenant, requireRoles(["admin", "editor"]), async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id, versionId } = req.params;

      // Verify template
      const templateRes = await dbPool.query(
        "SELECT * FROM prompt_templates WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );
      if (templateRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt template not found" }
        });
        return;
      }

      // Verify version
      const verCheck = await dbPool.query(
        "SELECT * FROM prompt_versions WHERE id = $1 AND template_id = $2 AND tenant_id = $3",
        [versionId, id, tenantId]
      );
      if (verCheck.rows.length === 0) {
        res.status(404).json({
          error: { message: "Prompt version not found" }
        });
        return;
      }

      // Deactivate version
      const deactivatedVer = await dbPool.query(
        "UPDATE prompt_versions SET is_active = false WHERE id = $1 AND tenant_id = $2 RETURNING *",
        [versionId, tenantId]
      );

      // If this version was active_version_id on template, set to null
      if (templateRes.rows[0].active_version_id === versionId) {
        await dbPool.query(
          "UPDATE prompt_templates SET active_version_id = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2",
          [id, tenantId]
        );
      }

      res.json({
        message: "Version deactivated successfully",
        version: deactivatedVer.rows[0]
      });
    } catch (err) {
      next(err);
    }
  });

  app.use("/api/v1/prompts", router);

  // Global error handler
  app.use((err, req, res, next) => {
    if (err.name === "ZodError") {
      res.status(400).json({
        error: {
          message: "Validation Error",
          details: err.errors
        }
      });
      return;
    }
    res.status(err.status || 500).json({
      error: { message: err.message || "Internal Server Error" }
    });
  });

  return app;
}

// Start standalone server if run directly
if (process.argv[1] && process.argv[1].includes("server.js")) {
  const dbPool = createPgPool({ connectionString: config.databaseUrl });
  const app = createApp(dbPool);
  app.listen(config.port, () => {
    console.log(`Prompt Management Service running on port ${config.port}`);
  });
}
