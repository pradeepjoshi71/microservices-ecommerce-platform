import express from "express";
import { z } from "zod";
import {
  createPgPool,
  createServiceApp,
  tenantContextMiddleware,
  requireTenant,
  requireInternalToken,
  startHttpServer
} from "@msep/shared";
import { config } from "./config.js";
import { retrieveGroundingProducts } from "./services/rag-retriever.js";
import { resolveActivePrompt, interpolatePrompt } from "./services/prompt-resolver.js";

const createSessionSchema = z.object({
  user_id: z.string().min(1, "User ID is required"),
  title: z.string().optional(),
  metadata: z.record(z.any()).optional()
});

const appendMessageSchema = z.object({
  role: z.enum(["user", "assistant", "system"]),
  content: z.string().min(1, "Message content is required"),
  metadata: z.record(z.any()).optional()
});

const retrieveSchema = z.object({
  query: z.string().min(1, "Query is required"),
  limit: z.number().int().positive().optional()
});

const chatOrchestrateSchema = z.object({
  message: z.string().min(1, "Message is required"),
  promptKey: z.string().optional().default("shopping_assistant"),
  sessionId: z.string().optional(),
  user_id: z.string().optional()
});

export function createApp(dbPool) {
  const app = createServiceApp({ serviceName: config.SERVICE_NAME });

  app.use(tenantContextMiddleware);

  // ─── Public Health Check Endpoints ─────────────────────────────────────────
  app.get("/health", (_req, res) => {
    res.json({
      status: "UP",
      service: config.SERVICE_NAME,
      timestamp: new Date().toISOString()
    });
  });

  // ─── Gateway-Only Internal Routes (ADR-008) ────────────────────────────────
  const internalRouter = express.Router();
  const internalTokenMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);

  internalRouter.use(internalTokenMiddleware);

  internalRouter.get("/status", (req, res) => {
    res.json({
      service: config.SERVICE_NAME,
      status: "ready",
      tenantId: req.tenantId || null
    });
  });

  // ─── LLM Orchestration via Prompt Management + RAG (Task 4.5.4.4) ────────
  const orchestrateHandler = async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const body = chatOrchestrateSchema.parse(req.body);

      // 1. Resolve Active Versioned Prompt via Prompt Management Service
      const promptObj = await resolveActivePrompt(body.promptKey, tenantId, req.app?.locals?.promptOptions || {});

      // 2. RAG Retrieval & Product Grounding
      const ragResult = await retrieveGroundingProducts(body.message, tenantId, req.app?.locals?.ragOptions || {});

      // 3. Interpolate System Prompt with Grounding Context & User Message
      const systemPromptContent = interpolatePrompt(promptObj.active_version.content, {
        grounding_context: ragResult.groundingText,
        user_message: body.message,
        store_name: tenantId
      });

      // 4. Call LLM Provider via Adapter
      let llmProvider = req.app?.locals?.llmProvider;
      if (!llmProvider) {
        const { MockLLMProvider } = await import("./providers/mock-llm-provider.js");
        llmProvider = new MockLLMProvider();
      }

      const llmResult = await llmProvider.chat({
        messages: [
          { role: "system", content: systemPromptContent },
          { role: "user", content: body.message }
        ]
      });

      // 5. Append Session Message History
      let activeSessionId = body.sessionId;
      if (dbPool) {
        if (!activeSessionId && body.user_id) {
          const newSessRes = await dbPool.query(
            "INSERT INTO assistant_sessions (tenant_id, user_id, title) VALUES ($1, $2, $3) RETURNING id",
            [tenantId, body.user_id, body.message.substring(0, 30)]
          );
          if (newSessRes.rows.length > 0) {
            activeSessionId = newSessRes.rows[0].id;
          }
        }

        if (activeSessionId) {
          await dbPool.query(
            "INSERT INTO assistant_messages (tenant_id, session_id, role, content) VALUES ($1, $2, $3, $4)",
            [tenantId, activeSessionId, "user", body.message]
          );
          await dbPool.query(
            "INSERT INTO assistant_messages (tenant_id, session_id, role, content) VALUES ($1, $2, $3, $4)",
            [tenantId, activeSessionId, "assistant", llmResult.content]
          );
        }
      }

      res.json({
        sessionId: activeSessionId || null,
        response: llmResult.content,
        promptKey: body.promptKey,
        promptVersion: promptObj.active_version.version_number,
        systemPromptUsed: systemPromptContent,
        grounding: {
          count: ragResult.products.length,
          products: ragResult.products
        },
        usage: llmResult.usage || { promptTokens: 30, completionTokens: 20, totalTokens: 50 }
      });
    } catch (err) {
      next(err);
    }
  };

  internalRouter.post("/chat", requireTenant, orchestrateHandler);
  internalRouter.post("/orchestrate", requireTenant, orchestrateHandler);

  // ─── RAG Retrieval & Grounding Route ──────────────────────────────────────
  const retrieveHandler = async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const body = retrieveSchema.parse(req.body);
      const ragOptions = req.app?.locals?.ragOptions || {};

      const result = await retrieveGroundingProducts(body.query, tenantId, {
        limit: body.limit,
        ...ragOptions
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  internalRouter.post("/retrieve", requireTenant, retrieveHandler);
  internalRouter.post("/grounding", requireTenant, retrieveHandler);

  // ─── Conversation Session Routes ──────────────────────────────────────────
  const sessionRouter = express.Router();
  sessionRouter.use(requireTenant);

  // POST /api/v1/assistant/sessions (Create Session)
  sessionRouter.post("/", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const body = createSessionSchema.parse(req.body);

      const result = await dbPool.query(
        `INSERT INTO assistant_sessions (tenant_id, user_id, title, metadata)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [tenantId, body.user_id, body.title || null, JSON.stringify(body.metadata || {})]
      );

      res.status(201).json(result.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/assistant/sessions (List Sessions)
  sessionRouter.get("/", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const userId = req.query.user_id;

      let query = "SELECT * FROM assistant_sessions WHERE tenant_id = $1";
      const params = [tenantId];

      if (userId) {
        query += " AND user_id = $2";
        params.push(userId);
      }

      query += " ORDER BY updated_at DESC";

      const result = await dbPool.query(query, params);
      res.json(result.rows);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/assistant/sessions/:id (Get Session Detail & Messages)
  sessionRouter.get("/:id", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const sessionRes = await dbPool.query(
        "SELECT * FROM assistant_sessions WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (sessionRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Assistant session not found" }
        });
        return;
      }

      const messagesRes = await dbPool.query(
        "SELECT * FROM assistant_messages WHERE session_id = $1 AND tenant_id = $2 ORDER BY created_at ASC",
        [id, tenantId]
      );

      res.json({
        ...sessionRes.rows[0],
        messages: messagesRes.rows
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/v1/assistant/sessions/:id/messages (Append Message)
  sessionRouter.post("/:id/messages", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;
      const body = appendMessageSchema.parse(req.body);

      // Check session exists for tenant
      const sessionRes = await dbPool.query(
        "SELECT id FROM assistant_sessions WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (sessionRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Assistant session not found" }
        });
        return;
      }

      // Insert message
      const msgRes = await dbPool.query(
        `INSERT INTO assistant_messages (tenant_id, session_id, role, content, metadata)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [tenantId, id, body.role, body.content, JSON.stringify(body.metadata || {})]
      );

      // Touch session updated_at
      await dbPool.query(
        "UPDATE assistant_sessions SET updated_at = NOW() WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      res.status(201).json(msgRes.rows[0]);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/assistant/sessions/:id/messages (List Messages)
  sessionRouter.get("/:id/messages", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const sessionRes = await dbPool.query(
        "SELECT id FROM assistant_sessions WHERE id = $1 AND tenant_id = $2",
        [id, tenantId]
      );

      if (sessionRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Assistant session not found" }
        });
        return;
      }

      const messagesRes = await dbPool.query(
        "SELECT * FROM assistant_messages WHERE session_id = $1 AND tenant_id = $2 ORDER BY created_at ASC",
        [id, tenantId]
      );

      res.json(messagesRes.rows);
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/v1/assistant/sessions/:id (Delete Session)
  sessionRouter.delete("/:id", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const { id } = req.params;

      const delRes = await dbPool.query(
        "DELETE FROM assistant_sessions WHERE id = $1 AND tenant_id = $2 RETURNING id",
        [id, tenantId]
      );

      if (delRes.rows.length === 0) {
        res.status(404).json({
          error: { message: "Assistant session not found" }
        });
        return;
      }

      res.json({ success: true, message: "Assistant session deleted" });
    } catch (err) {
      next(err);
    }
  });

  internalRouter.use("/sessions", sessionRouter);
  app.use("/api/v1/assistant", internalRouter);

  // Global Error Handler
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

if (process.argv[1] && process.argv[1].includes("server.js")) {
  const dbPool = createPgPool({ connectionString: config.DATABASE_URL });
  const app = createApp(dbPool);
  startHttpServer({
    app,
    port: config.PORT,
    serviceName: config.SERVICE_NAME
  });
}
