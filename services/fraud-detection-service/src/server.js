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

const assessSchema = z.object({
  user_id: z.string().min(1, "User ID is required"),
  order_id: z.string().optional(),
  amount: z.number().positive().optional(),
  currency: z.string().optional().default("USD"),
  ip_address: z.string().optional(),
  device_id: z.string().optional()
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

  // POST /api/v1/fraud/assess (Fraud Risk Assessment Endpoint)
  internalRouter.post("/assess", async (req, res, next) => {
    try {
      const payload = assessSchema.parse(req.body);
      const tenantId = req.tenantId;

      // Basic rule evaluation logic
      let riskScore = 0.05; // Base low risk score
      const riskFactors = [];

      if (payload.amount && payload.amount > 5000) {
        riskScore += 0.45;
        riskFactors.push("HIGH_TRANSACTION_AMOUNT");
      }

      let decision = "ALLOW";
      if (riskScore >= 0.80) {
        decision = "BLOCK";
      } else if (riskScore >= 0.40) {
        decision = "REVIEW";
      }

      let assessmentId = `fraud-${Date.now()}`;
      if (dbPool) {
        const dbRes = await dbPool.query(
          `INSERT INTO fraud_assessments (tenant_id, user_id, order_id, risk_score, decision, risk_factors, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [
            tenantId,
            payload.user_id,
            payload.order_id || null,
            riskScore,
            decision,
            JSON.stringify(riskFactors),
            JSON.stringify({ amount: payload.amount, ip: payload.ip_address })
          ]
        );
        if (dbRes.rows.length > 0) {
          assessmentId = dbRes.rows[0].id;
        }
      }

      res.json({
        id: assessmentId,
        tenantId,
        userId: payload.user_id,
        orderId: payload.order_id || null,
        riskScore,
        decision,
        riskFactors,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      next(err);
    }
  });

  app.use("/api/v1/fraud", internalRouter);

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
