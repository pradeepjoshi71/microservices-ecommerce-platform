import pino from "pino";
import { getCorrelationId } from "./correlation.js";

export function createLogger(serviceName) {
  return pino({
    name: serviceName,
    level: process.env.LOG_LEVEL || "info",
    base: {
      service: serviceName,
      environment: process.env.NODE_ENV || "development"
    },
    formatters: {
      level(label) {
        return { level: label };
      }
    },
    timestamp: pino.stdTimeFunctions.isoTime
  });
}

export function withRequestContext(logger, extra = {}) {
  const correlationId = getCorrelationId();
  if (typeof logger.child !== "function") {
    return logger;
  }

  return logger.child({
    correlationId,
    ...extra
  });
}
