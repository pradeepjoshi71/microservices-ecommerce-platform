import test from "node:test";
import assert from "node:assert/strict";
import { transition, isTerminal, RETURN_STATUS } from "./services/return-state-machine.js";
import { calculateRefundAmount } from "./services/refund-calculator.js";
import { processApprovedReturn } from "./services/return-processor.js";

// ─── State Machine Tests ─────────────────────────────────────────────────────

test("ReturnStateMachine — REQUESTED → APPROVED via approve()", () => {
  const next = transition(RETURN_STATUS.REQUESTED, "approve");
  assert.equal(next, RETURN_STATUS.APPROVED);
});

test("ReturnStateMachine — REQUESTED → REJECTED via reject()", () => {
  const next = transition(RETURN_STATUS.REQUESTED, "reject");
  assert.equal(next, RETURN_STATUS.REJECTED);
});

test("ReturnStateMachine — APPROVED → PROCESSING via beginProcessing()", () => {
  const next = transition(RETURN_STATUS.APPROVED, "beginProcessing");
  assert.equal(next, RETURN_STATUS.PROCESSING);
});

test("ReturnStateMachine — PROCESSING → COMPLETED via complete()", () => {
  const next = transition(RETURN_STATUS.PROCESSING, "complete");
  assert.equal(next, RETURN_STATUS.COMPLETED);
});

test("ReturnStateMachine — rejects illegal transition REQUESTED → COMPLETED", () => {
  assert.throws(
    () => transition(RETURN_STATUS.REQUESTED, "complete"),
    /Invalid transition/
  );
});

test("ReturnStateMachine — rejects illegal transition COMPLETED → APPROVED", () => {
  assert.throws(
    () => transition(RETURN_STATUS.COMPLETED, "approve"),
    /Invalid transition/
  );
});

test("ReturnStateMachine — rejects illegal transition REJECTED → APPROVED", () => {
  assert.throws(
    () => transition(RETURN_STATUS.REJECTED, "approve"),
    /Invalid transition/
  );
});

test("ReturnStateMachine — rejects unknown action", () => {
  assert.throws(
    () => transition(RETURN_STATUS.REQUESTED, "void"),
    /Unknown return action/
  );
});

test("ReturnStateMachine — COMPLETED and REJECTED are terminal", () => {
  assert.equal(isTerminal(RETURN_STATUS.COMPLETED), true);
  assert.equal(isTerminal(RETURN_STATUS.REJECTED), true);
});

test("ReturnStateMachine — REQUESTED, APPROVED, PROCESSING are not terminal", () => {
  assert.equal(isTerminal(RETURN_STATUS.REQUESTED), false);
  assert.equal(isTerminal(RETURN_STATUS.APPROVED), false);
  assert.equal(isTerminal(RETURN_STATUS.PROCESSING), false);
});

// ─── Refund Calculator Tests ─────────────────────────────────────────────────

test("RefundCalculator — returns full order total as refund amount", async () => {
  const mockOrderClient = {
    async get(url, opts) {
      assert.ok(url.includes("order-123"));
      assert.equal(opts.headers["x-internal-token"], "token-abc");
      return {
        data: {
          order: {
            id: "order-123",
            totalAmount: 1500.00,
            currency: "INR",
            paymentReference: "pay-ref-xyz"
          }
        }
      };
    }
  };

  const result = await calculateRefundAmount({
    orderClient: mockOrderClient,
    orderId: "order-123",
    tenantId: "t1",
    internalToken: "token-abc"
  });

  assert.equal(result.refundAmount, 1500);
  assert.equal(result.currency, "INR");
  assert.equal(result.paymentReference, "pay-ref-xyz");
});

test("RefundCalculator — throws when order not found", async () => {
  const mockOrderClient = {
    async get() {
      return { data: { order: null } };
    }
  };

  await assert.rejects(
    () => calculateRefundAmount({
      orderClient: mockOrderClient,
      orderId: "order-missing",
      tenantId: "t1",
      internalToken: "token-abc"
    }),
    /Order not found/
  );
});

// ─── Return Processor Tests ──────────────────────────────────────────────────

function makeProcessorDb(initialReturn) {
  const returns = [{ ...initialReturn }];
  const queries = [];

  return {
    _returns: returns,
    _queries: queries,
    async connect() {
      return {
        async query(q, params = []) {
          queries.push({ q, params });
          return { rows: [], rowCount: 0 };
        },
        release() {}
      };
    },
    async query(q, params = []) {
      queries.push({ q, params });
      const upper = q.trim().toUpperCase();
      if (upper.includes("UPDATE RETURN_REQUESTS")) {
        const status = params[0];
        const id = params[1];
        const row = returns.find((r) => r.id === id);
        if (row) row.status = status;
        return { rows: [{ ...row }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
}

const mockLogger = { info: () => {}, warn: () => {}, error: () => {} };

test("ReturnProcessor — happy path: APPROVED → PROCESSING → COMPLETED", async () => {
  const returnReq = {
    id: "ret-1",
    tenant_id: "t1",
    order_id: "order-abc",
    customer_id: "cust-1",
    refund_amount: "500.00",
    currency: "INR",
    payment_reference: "pay-ref-1",
    status: "APPROVED"
  };

  const db = makeProcessorDb(returnReq);

  let paymentCalled = false;
  let commissionCalled = false;
  let eventPublished = false;

  const result = await processApprovedReturn({
    pool: db,
    paymentClient: {
      async post(url, body) {
        assert.equal(url, "/payments/refund");
        assert.equal(body.paymentId, "pay-ref-1");
        paymentCalled = true;
        return { data: { payment: { paymentId: "pay-ref-1", status: "refunded", gateway: "mockpay" } } };
      }
    },
    commissionClient: {
      async post() {
        commissionCalled = true;
        return { data: {} };
      }
    },
    inventoryClient: {
      async post() { return { data: {} }; }
    },
    reconciliationClient: null,
    rabbitMq: {
      async publish(key) {
        assert.equal(key, "return.completed");
        eventPublished = true;
      }
    },
    internalToken: "token-xyz",
    logger: mockLogger,
    returnRequest: returnReq
  });

  assert.equal(result.status, "completed");
  assert.ok(paymentCalled);
  assert.ok(commissionCalled);
  assert.ok(eventPublished);
  // Status should be COMPLETED in DB
  assert.equal(db._returns[0].status, RETURN_STATUS.COMPLETED);
});

test("ReturnProcessor — ambiguous payment: stays PROCESSING, registers reconciliation", async () => {
  const returnReq = {
    id: "ret-2",
    tenant_id: "t1",
    order_id: "order-def",
    customer_id: "cust-2",
    refund_amount: "200.00",
    currency: "INR",
    payment_reference: "pay-ref-2",
    status: "APPROVED"
  };

  const db = makeProcessorDb(returnReq);
  let reconciliationCalled = false;

  const result = await processApprovedReturn({
    pool: db,
    paymentClient: {
      async post() {
        return { data: { payment: { paymentId: "pay-ref-2", status: "pending_verification" } } };
      }
    },
    commissionClient: { async post() { return { data: {} }; } },
    inventoryClient: { async post() { return { data: {} }; } },
    reconciliationClient: {
      async post() {
        reconciliationCalled = true;
        return { data: {} };
      }
    },
    rabbitMq: { async publish() {} },
    internalToken: "token-xyz",
    logger: mockLogger,
    returnRequest: returnReq
  });

  assert.equal(result.status, "ambiguous");
  assert.ok(reconciliationCalled);
  // Should remain in PROCESSING (not COMPLETED)
  assert.equal(db._returns[0].status, RETURN_STATUS.PROCESSING);
});

test("ReturnProcessor — hard payment failure: reverts to APPROVED", async () => {
  const returnReq = {
    id: "ret-3",
    tenant_id: "t1",
    order_id: "order-ghi",
    customer_id: "cust-3",
    refund_amount: "300.00",
    currency: "INR",
    payment_reference: "pay-ref-3",
    status: "APPROVED"
  };

  const db = makeProcessorDb(returnReq);

  await assert.rejects(
    () => processApprovedReturn({
      pool: db,
      paymentClient: {
        async post() {
          return { data: { payment: { paymentId: "pay-ref-3", status: "failed" } } };
        }
      },
      commissionClient: { async post() { return { data: {} }; } },
      inventoryClient: { async post() { return { data: {} }; } },
      reconciliationClient: null,
      rabbitMq: { async publish() {} },
      internalToken: "token-xyz",
      logger: mockLogger,
      returnRequest: returnReq
    }),
    /Refund failed/
  );

  // Status should be reverted to APPROVED
  assert.equal(db._returns[0].status, RETURN_STATUS.APPROVED);
});
