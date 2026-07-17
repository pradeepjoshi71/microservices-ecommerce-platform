import express from "express";
import cors from "cors";
import helmet from "helmet";
import {
  Registry,
  Histogram,
  collectDefaultMetrics
} from "prom-client";
import { correlationIdMiddleware, getCorrelationId } from "./correlation.js";
import { createLogger, withRequestContext } from "./logger.js";
import { checkHealth } from "./health.js";

export function createServiceApp({ serviceName, version = "1.0.0" }) {
  const logger = createLogger(serviceName);
  const app = express();
  const metricsRegistry = new Registry();

  collectDefaultMetrics({
    prefix: `${serviceName.replace(/-/g, "_")}_`,
    register: metricsRegistry
  });

  const requestDuration = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request duration in seconds",
    labelNames: ["service", "method", "route", "status_code"],
    registers: [metricsRegistry],
    buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5]
  });

  app.locals.logger = logger;
  app.locals.ready = false;
  app.locals.serviceName = serviceName;
  app.locals.healthChecks = {};
  app.locals.metricsRegistry = metricsRegistry;
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use(correlationIdMiddleware);
  app.use((req, res, next) => {
    const startedAt = process.hrtime.bigint();

    res.on("finish", () => {
      const duration = Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      requestDuration
        .labels(
          serviceName,
          req.method,
          req.route?.path || req.path,
          String(res.statusCode)
        )
        .observe(duration);

      withRequestContext(logger).info({
        event: "http.request.completed",
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Math.round(duration * 1000),
        correlationId: getCorrelationId()
      });
    });

    next();
  });

  app.get("/healthz", (_req, res) => {
    res.json({
      status: "ok",
      service: serviceName,
      version,
      timestamp: new Date().toISOString()
    });
  });

  app.get("/readyz", async (_req, res) => {
    if (!app.locals.ready) {
      res.status(503).json({
        status: "not_ready",
        service: serviceName
      });
      return;
    }

    const health = await checkHealth(app.locals.healthChecks);

    if (health.status !== "UP") {
      res.status(503).json({
        status: "down",
        service: serviceName,
        ...health
      });
      return;
    }

    res.json({
      status: "ready",
      service: serviceName,
      ...health
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", metricsRegistry.contentType);
    res.send(await metricsRegistry.metrics());
  });

  app.use((error, _req, res, _next) => {
    withRequestContext(logger).error({
      event: "request.failed",
      message: error.message,
      stack: error.stack
    });

    res.status(error.statusCode || 500).json({
      error: {
        message: error.publicMessage || error.message || "Unexpected error",
        correlationId: getCorrelationId()
      }
    });
  });

  return app;
}

export async function startHttpServer({
  app,
  port,
  serviceName,
  onStartup,
  onShutdown
}) {
  const logger = app.locals.logger || createLogger(serviceName);

  if (onStartup) {
    await onStartup();
  }

  app.locals.ready = true;

  const server = app.listen(port, () => {
    logger.info({
      event: "server.started",
      port,
      service: serviceName
    });
  });

  const shutdown = async (signal) => {
    logger.info({
      event: "server.shutdown.requested",
      signal,
      service: serviceName
    });

    app.locals.ready = false;

    server.close(async () => {
      if (onShutdown) {
        await onShutdown();
      }

      logger.info({
        event: "server.shutdown.completed",
        signal,
        service: serviceName
      });
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  return server;
}
