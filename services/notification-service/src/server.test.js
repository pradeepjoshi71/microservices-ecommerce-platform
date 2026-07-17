import test from "node:test";
import assert from "node:assert/strict";
import { getEventData, handleNotificationMessage } from "./consumers/index.js";

test("Notification Service — getEventData tolerates both old and new envelope shapes", () => {
  const oldShape = { orderId: "order-123" };
  const newShape = {
    id: "evt-123",
    specversion: "1.0",
    type: "order.paid",
    source: "order-service",
    time: "2026-07-14T00:00:00Z",
    data: { orderId: "order-123" },
    tenantId: "t1"
  };

  assert.deepEqual(getEventData(oldShape), oldShape);
  assert.deepEqual(getEventData(newShape), newShape.data);
});

test("Notification Service — handleNotificationMessage caches and limits history", () => {
  const cache = [];
  const logger = { info: () => {} };

  handleNotificationMessage({ orderId: "order-1" }, "order.paid", cache, logger);
  assert.equal(cache.length, 1);
  assert.equal(cache[0].payload.orderId, "order-1");

  // Fill cache beyond 20
  for (let i = 0; i < 25; i++) {
    handleNotificationMessage({ orderId: `order-${i}` }, "order.paid", cache, logger);
  }

  assert.equal(cache.length, 20);
});
