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

test("Notification Service — handles return.requested event", () => {
  const cache = [];
  const logger = { info: () => {} };

  handleNotificationMessage(
    { returnId: "ret-1", orderId: "order-1", customerId: "cust-1", reason: "Item broken" },
    "return.requested",
    cache,
    logger
  );

  assert.equal(cache.length, 1);
  assert.equal(cache[0].routingKey, "return.requested");
  assert.equal(cache[0].payload.returnId, "ret-1");
  assert.equal(cache[0].channel, "email+sms");
  assert.ok(cache[0].deliveredAt);
});

test("Notification Service — handles return.approved event", () => {
  const cache = [];
  const logger = { info: () => {} };

  handleNotificationMessage(
    { returnId: "ret-2", orderId: "order-2" },
    "return.approved",
    cache,
    logger
  );

  assert.equal(cache[0].routingKey, "return.approved");
});

test("Notification Service — handles return.rejected event", () => {
  const cache = [];
  const logger = { info: () => {} };

  handleNotificationMessage(
    { returnId: "ret-3", orderId: "order-3", reason: "Policy violation" },
    "return.rejected",
    cache,
    logger
  );

  assert.equal(cache[0].routingKey, "return.rejected");
});

test("Notification Service — handles return.completed event", () => {
  const cache = [];
  const logger = { info: () => {} };

  handleNotificationMessage(
    { returnId: "ret-4", orderId: "order-4", refundAmount: 500, currency: "INR" },
    "return.completed",
    cache,
    logger
  );

  assert.equal(cache[0].routingKey, "return.completed");
  assert.equal(cache[0].payload.refundAmount, 500);
});
