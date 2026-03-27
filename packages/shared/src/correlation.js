import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

const store = new AsyncLocalStorage();

export function correlationIdMiddleware(req, res, next) {
  const correlationId = req.headers["x-correlation-id"] || randomUUID();
  res.setHeader("x-correlation-id", correlationId);

  store.run({ correlationId }, () => {
    next();
  });
}

export function getCorrelationId() {
  return store.getStore()?.correlationId;
}
