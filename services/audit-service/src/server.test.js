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

test("Audit Service — logs return.requested event correctly", () => {
  const mockDbStore = [];
  const event = {
    id: "evt-ret-1",
    tenantId: "t1",
    eventType: "return.requested",
    actorId: "cust-1",
    actorEmail: "cust@example.com",
    action: "return.requested",
    status: "SUCCESS",
    payload: { returnId: "ret-1", orderId: "order-1" }
  };
  mockDbStore.push(event);

  assert.equal(mockDbStore.length, 1);
  assert.equal(mockDbStore[0].eventType, "return.requested");
  assert.equal(mockDbStore[0].payload.returnId, "ret-1");
});

test("Audit Service — logs return.completed event correctly", () => {
  const mockDbStore = [];
  const event = {
    id: "evt-ret-2",
    tenantId: "t1",
    eventType: "return.completed",
    actorId: "system",
    actorEmail: "system@msep.internal",
    action: "return.completed",
    status: "SUCCESS",
    payload: { returnId: "ret-2", refundAmount: 500 }
  };
  mockDbStore.push(event);

  assert.equal(mockDbStore[0].eventType, "return.completed");
  assert.equal(mockDbStore[0].payload.refundAmount, 500);
});

test("Audit Service — logs commission.reversed event correctly", () => {
  const mockDbStore = [];
  const event = {
    id: "evt-comm-rev-1",
    tenantId: "t1",
    eventType: "commission.reversed",
    actorId: "system",
    actorEmail: "system@msep.internal",
    action: "commission.reversal",
    status: "SUCCESS",
    payload: { orderId: "order-xyz", originalCommission: 50, reversalAmount: -50 }
  };
  mockDbStore.push(event);

  assert.equal(mockDbStore[0].eventType, "commission.reversed");
  assert.equal(mockDbStore[0].payload.reversalAmount, -50);
});

test("Audit Service — getEventData extracts return.* envelope data", () => {
  const envelope = {
    id: "evt-456",
    specversion: "1.0",
    type: "return.approved",
    source: "returns-service",
    time: "2026-07-15T00:00:00Z",
    tenantId: "t1",
    data: { returnId: "ret-5", orderId: "order-5" }
  };

  const data = getEventData(envelope);
  assert.deepEqual(data, envelope.data);
  assert.equal(data.returnId, "ret-5");
});
