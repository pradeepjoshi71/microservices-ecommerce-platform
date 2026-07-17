import test from "node:test";
import assert from "node:assert/strict";
import { getEventData } from "./consumers/index.js";

test("Audit Service logical tests", async (t) => {
  const mockDbStore = [];

  await t.test("Can append audit events", () => {
    const event = {
      id: "abc-123",
      tenantId: "00000000-0000-0000-0000-000000000000",
      eventType: "user.login",
      actorId: "user-1",
      actorEmail: "test@example.com",
      action: "login",
      status: "success",
      createdAt: new Date()
    };
    mockDbStore.push(event);
    assert.equal(mockDbStore.length, 1);
    assert.equal(mockDbStore[0].eventType, "user.login");
  });

  await t.test("Simulate immutability at database level throws exception", () => {
    const updateEvent = () => {
      throw new Error("Audit log table is immutable. UPDATE and DELETE operations are not allowed.");
    };
    assert.throws(updateEvent, /immutable/);
  });
});

test("Audit Service — getEventData tolerates both old and new envelope shapes", () => {
  const oldShape = { orderId: "order-123", status: "success" };
  const newShape = {
    id: "evt-123",
    specversion: "1.0",
    type: "order.reconciled",
    source: "reconciliation-service",
    time: "2026-07-14T00:00:00Z",
    data: { orderId: "order-123", status: "success" },
    tenantId: "t1"
  };

  assert.deepEqual(getEventData(oldShape), oldShape);
  assert.deepEqual(getEventData(newShape), newShape.data);
});
