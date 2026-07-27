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
import { createEvalRouter } from "./routes/eval.js";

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

  app.get("/healthz", (_req, res) => {
    res.json({
      status: "ok",
      service: config.SERVICE_NAME
    });
  });

  // ─── Internal Token & Tenant Context Protected Routes ─────────────────────
  const internalRouter = express.Router();
  const internalTokenMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);

  internalRouter.use(internalTokenMiddleware);
  internalRouter.use(requireTenant);

  internalRouter.get("/status", (req, res) => {
    res.json({
      service: config.SERVICE_NAME,
      status: "ready",
      tenantId: req.tenantId || null
    });
  });

  // Mount Evaluation Benchmark Routes under /api/v1/eval
  const evalRouter = createEvalRouter(dbPool);
  internalRouter.use("/", evalRouter);

  app.use("/api/v1/eval", internalRouter);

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
