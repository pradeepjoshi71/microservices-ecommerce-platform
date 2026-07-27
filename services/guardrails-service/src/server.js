import express from "express";
import { z } from "zod";
import {
  createServiceApp,
  tenantContextMiddleware,
  requireTenant,
  startHttpServer
} from "@msep/shared";
import { config } from "./config.js";
import { detectPromptInjection } from "./prompt-injection-detector.js";
import { redactPii } from "./pii-redactor.js";
import { evaluateDomainScope } from "./domain-scope-filter.js";

const analyzeInputSchema = z.object({
  input: z.string().min(1, "Input text is required"),
  blockThreshold: z.number().min(0).max(1).optional(),
  flagThreshold: z.number().min(0).max(1).optional()
});

const analyzeOutputSchema = z.object({
  output: z.string().min(1, "Output text is required"),
  strictMode: z.boolean().optional()
});

const redactPiiSchema = z.object({
  text: z.string(),
  types: z.array(z.string()).optional(),
  customPlaceholder: z.string().optional()
});

export function createApp() {
  const app = createServiceApp({ serviceName: config.SERVICE_NAME });

  app.use(tenantContextMiddleware);

  // ─── Health Check Endpoints ────────────────────────────────────────────────
  app.get("/health", (_req, res) => {
    res.json({
      status: "UP",
      service: config.SERVICE_NAME,
      timestamp: new Date().toISOString()
    });
  });

  // ─── Tenant-Aware Guardrails Endpoints ────────────────────────────────────
  const router = express.Router();

  router.get("/status", (req, res) => {
    res.json({
      service: config.SERVICE_NAME,
      status: "ready",
      tenantId: req.tenantId || null
    });
  });

  // Handler for prompt injection analysis & input evaluation
  const analyzeInputHandler = async (req, res, next) => {
    try {
      const body = analyzeInputSchema.parse(req.body);
      const tenantId = req.tenantId;

      const detectionResult = detectPromptInjection(body.input, {
        blockThreshold: body.blockThreshold,
        flagThreshold: body.flagThreshold
      });

      const piiResult = redactPii(body.input);

      res.json({
        allowed: detectionResult.action !== "block",
        action: detectionResult.action,
        score: detectionResult.score,
        detectedPatterns: detectionResult.detectedPatterns,
        reason: detectionResult.reason,
        pii: {
          hasPii: piiResult.hasPii,
          detectedTypes: piiResult.detectedTypes,
          count: piiResult.count,
          redactedText: piiResult.redactedText
        },
        tenantId,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      next(err);
    }
  };

  // Handler for output domain scope & off-topic filtering
  const analyzeOutputHandler = async (req, res, next) => {
    try {
      const body = analyzeOutputSchema.parse(req.body);
      const tenantId = req.tenantId;

      const scopeResult = evaluateDomainScope(body.output, {
        strictMode: body.strictMode
      });

      const piiResult = redactPii(body.output);

      res.json({
        allowed: scopeResult.action !== "block",
        action: scopeResult.action,
        isOffTopic: scopeResult.isOffTopic,
        confidenceScore: scopeResult.confidenceScore,
        category: scopeResult.category,
        reason: scopeResult.reason,
        pii: {
          hasPii: piiResult.hasPii,
          detectedTypes: piiResult.detectedTypes,
          count: piiResult.count,
          redactedText: piiResult.redactedText
        },
        tenantId,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      next(err);
    }
  };

  // Handler for explicit PII redaction
  const redactPiiHandler = async (req, res, next) => {
    try {
      const body = redactPiiSchema.parse(req.body);
      const tenantId = req.tenantId;

      const result = redactPii(body.text, {
        types: body.types,
        customPlaceholder: body.customPlaceholder
      });

      res.json({
        originalText: result.originalText,
        redactedText: result.redactedText,
        hasPii: result.hasPii,
        detectedTypes: result.detectedTypes,
        count: result.count,
        tenantId,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      next(err);
    }
  };

  router.post("/analyze-input", requireTenant, analyzeInputHandler);
  router.post("/check-injection", requireTenant, analyzeInputHandler);
  router.post("/analyze-output", requireTenant, analyzeOutputHandler);
  router.post("/check-scope", requireTenant, analyzeOutputHandler);
  router.post("/redact-pii", requireTenant, redactPiiHandler);

  app.use("/api/v1/guardrails", router);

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
  const app = createApp();
  startHttpServer({
    app,
    port: config.PORT,
    serviceName: config.SERVICE_NAME
  });
}
