import test from "node:test";
import assert from "node:assert/strict";
import { runReconciliationSweep } from "./jobs/reconciliation-scheduler.js";

function makeDb(initialAmbiguous = [], initialAttempts = []) {
  const ambiguous = [...initialAmbiguous];
  const attempts = [...initialAttempts];
  let committed = false;
  let rolledBack = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase().replace(/\s+/g, " ");
      if (upper.startsWith("BEGIN")) return { rowCount: 0 };
      if (upper.startsWith("COMMIT")) { committed = true; return { rowCount: 0 }; }
      if (upper.startsWith("ROLLBACK")) { rolledBack = true; return { rowCount: 0 }; }

      if (upper.startsWith("SELECT ID, ORDER_ID, TENANT_ID, TYPE, REASON FROM AMBIGUOUS_ORDERS")) {
        const unresolved = ambiguous.filter((a) => a.status === "unresolved").map((a) => ({
          ...a,
          type: a.type || "payment"
        }));
        return { rows: unresolved, rowCount: unresolved.length };
      }

      if (upper.startsWith("INSERT INTO RESOLUTION_ATTEMPTS")) {
        const row = {
          id: `att-${attempts.length + 1}`,
          ambiguous_order_id: params[0],
          action_taken: params[1],
          status: params[2],
          created_at: new Date()
        };
        attempts.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("UPDATE AMBIGUOUS_ORDERS")) {
        const id = params[0];
        const row = ambiguous.find((a) => a.id === id);
        if (row) {
          row.status = "resolved";
          row.updated_at = new Date();
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _ambiguous: ambiguous,
    _attempts: attempts,
    _committed() { return committed; },
    _rolledBack() { return rolledBack; },
    async connect() {
      return client;
    },
    async query(q, params = []) {
      return client.query(q, params);
    }
  };
}

const mockLogger = {
  info: () => {},
  error: () => {},
  warn: () => {}
};

test("Reconciliation Scheduler — resolves ambiguous orders successfully", async () => {
  const db = makeDb([
    { id: "amb-1", order_id: "order-123", tenant_id: "t1", reason: "payment_timeout", status: "unresolved" }
  ]);

  const mockOrderClient = {
    async get(url) {
      assert.ok(url.includes("order-123"));
      return {
        data: {
          order: {
            id: "order-123",
            status: "confirmed",
            paymentReference: "pay-ref-1"
          }
        }
      };
    }
  };

  const mockPaymentClient = {
    async post(url, body) {
      assert.equal(url, "/payments/capture");
      assert.equal(body.paymentId, "pay-ref-1");
      return {
        data: {
          payment: {
            paymentId: "pay-ref-1",
            status: "captured"
          }
        }
      };
    }
  };

  let auditEmitted = false;
  async function mockEmitAudit(event) {
    assert.equal(event.eventType, "order.reconciled");
    assert.equal(event.status, "SUCCESS");
    assert.equal(event.payload.orderId, "order-123");
    auditEmitted = true;
  }

  const count = await runReconciliationSweep({
    pool: db,
    orderClient: mockOrderClient,
    paymentClient: mockPaymentClient,
    emitAuditEvent: mockEmitAudit,
    logger: mockLogger
  });

  assert.equal(count, 1);
  assert.equal(db._ambiguous[0].status, "resolved");
  assert.equal(db._attempts.length, 1);
  assert.equal(db._attempts[0].status, "SUCCESS");
  assert.equal(db._attempts[0].action_taken, "auto_confirm_order_and_payment");
  assert.ok(auditEmitted);
  assert.ok(db._committed());
});

test("Reconciliation Scheduler — resolves failed/cancelled ambiguous orders", async () => {
  const db = makeDb([
    { id: "amb-1", order_id: "order-123", tenant_id: "t1", reason: "payment_timeout", status: "unresolved" }
  ]);

  const mockOrderClient = {
    async get() {
      return {
        data: {
          order: {
            id: "order-123",
            status: "payment_failed",
            paymentReference: "pay-ref-1"
          }
        }
      };
    }
  };

  const mockPaymentClient = {
    async post() {
      return {
        data: {
          payment: {
            paymentId: "pay-ref-1",
            status: "failed"
          }
        }
      };
    }
  };

  let auditEmitted = false;
  async function mockEmitAudit(event) {
    assert.equal(event.status, "FAILED");
    auditEmitted = true;
  }

  const count = await runReconciliationSweep({
    pool: db,
    orderClient: mockOrderClient,
    paymentClient: mockPaymentClient,
    emitAuditEvent: mockEmitAudit,
    logger: mockLogger
  });

  assert.equal(count, 1);
  assert.equal(db._attempts[0].status, "FAILED");
  assert.ok(auditEmitted);
});

test("Reconciliation Scheduler — resolves ambiguous refund via refund retry path", async () => {
  const db = makeDb([
    {
      id: "amb-refund-1",
      order_id: "ret-abc",
      tenant_id: "t1",
      reason: "refund_pending_verification:pay-ref-return-1",
      status: "unresolved",
      type: "refund"
    }
  ]);

  // orderClient should NOT be called for refund rows
  const mockOrderClient = {
    async get() {
      throw new Error("orderClient should not be called for refund ambiguous rows");
    }
  };

  const mockPaymentClient = {
    async post(url, body) {
      assert.equal(url, "/payments/refund");
      assert.equal(body.paymentId, "pay-ref-return-1");
      return {
        data: {
          payment: {
            paymentId: "pay-ref-return-1",
            status: "refunded"
          }
        }
      };
    }
  };

  let auditEmitted = false;
  async function mockEmitAudit(event) {
    assert.equal(event.eventType, "return.reconciled");
    assert.equal(event.status, "SUCCESS");
    assert.equal(event.payload.returnId, "ret-abc");
    auditEmitted = true;
  }

  const count = await runReconciliationSweep({
    pool: db,
    orderClient: mockOrderClient,
    paymentClient: mockPaymentClient,
    emitAuditEvent: mockEmitAudit,
    logger: mockLogger
  });

  assert.equal(count, 1);
  assert.equal(db._ambiguous[0].status, "resolved");
  assert.equal(db._attempts[0].action_taken, "auto_refund_confirmed");
  assert.equal(db._attempts[0].status, "SUCCESS");
  assert.ok(auditEmitted);
});

test("Reconciliation Scheduler — routes by type column correctly without prefix matching", async () => {
  const db = makeDb([
    {
      id: "amb-refund-test",
      order_id: "ret-xyz",
      tenant_id: "t1",
      reason: "metadata-only-no-prefix",
      status: "unresolved",
      type: "refund"
    }
  ]);

  const mockOrderClient = {
    async get() {
      throw new Error("should not call orderClient");
    }
  };

  let refundPaymentIdCalled = null;
  const mockPaymentClient = {
    async post(url, body) {
      assert.equal(url, "/payments/refund");
      refundPaymentIdCalled = body.paymentId;
      return {
        data: {
          payment: {
            paymentId: body.paymentId,
            status: "refunded"
          }
        }
      };
    }
  };

  async function mockEmitAudit() {}

  const count = await runReconciliationSweep({
    pool: db,
    orderClient: mockOrderClient,
    paymentClient: mockPaymentClient,
    emitAuditEvent: mockEmitAudit,
    logger: mockLogger
  });

  assert.equal(count, 1);
  assert.equal(db._ambiguous[0].status, "resolved");
  assert.equal(refundPaymentIdCalled, "metadata-only-no-prefix");
});

