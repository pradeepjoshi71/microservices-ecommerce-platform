import test from "node:test";
import assert from "node:assert/strict";
import { OrderSagaOrchestrator } from "./services/saga/order-saga.js";
import { runSagaRecoverySweep } from "./jobs/saga-recovery.js";

// Mock DB Pool
function makeDb(initialOrders = []) {
  const orders = [...initialOrders];
  let committed = false;
  let rolledBack = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase().replace(/\s+/g, " ");
      if (upper.startsWith("BEGIN")) return { rowCount: 0 };
      if (upper.startsWith("COMMIT")) { committed = true; return { rowCount: 0 }; }
      if (upper.startsWith("ROLLBACK")) { rolledBack = true; return { rowCount: 0 }; }

      if (upper.startsWith("SELECT ID, USER_ID, STATUS, TOTAL_AMOUNT")) {
        const stuck = orders.filter((o) => o.status === "pending");
        return { rows: stuck, rowCount: stuck.length };
      }

      if (upper.startsWith("UPDATE ORDERS")) {
        const id = params[0];
        const row = orders.find((o) => o.id === id);
        if (row) {
          row.status = "failed";
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _orders: orders,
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

test("Order Saga — happy path confirms all steps", async () => {
  let couponReserved = false;
  let couponApplied = false;
  let inventoryReserved = false;
  let inventoryConfirmed = false;
  let walletHeld = false;
  let walletDebited = false;
  let paymentAuthorized = false;
  let paymentCaptured = false;

  const clients = {
    couponClient: {
      async post(url) {
        if (url.includes("reserve")) { couponReserved = true; return { data: { reservationId: "c-1" } }; }
        if (url.includes("apply")) { couponApplied = true; return { data: {} }; }
      }
    },
    inventoryClient: {
      async post(url) {
        if (url.includes("reserve")) { inventoryReserved = true; return { data: { reservationId: "i-1" } }; }
        if (url.includes("confirm")) { inventoryConfirmed = true; return { data: {} }; }
      }
    },
    walletClient: {
      async post(url) {
        if (url.includes("hold")) { walletHeld = true; return { data: { holdId: "w-1" } }; }
        if (url.includes("debit")) { walletDebited = true; return { data: {} }; }
      }
    },
    loyaltyClient: {
      async post() { return { data: {} }; }
    },
    paymentClient: {
      async post(url) {
        if (url.includes("authorize")) { paymentAuthorized = true; return { data: { payment: { paymentId: "p-1", status: "approved" } } }; }
        if (url.includes("capture")) { paymentCaptured = true; return { data: { payment: { paymentId: "p-1", status: "captured" } } }; }
      }
    }
  };

  const orchestrator = new OrderSagaOrchestrator({
    orderId: "order-1",
    userId: "user-1",
    tenantId: "t1",
    cart: {
      couponCode: "SAVE10",
      items: [{ productId: "prod-1", quantity: 2 }],
      totalAmount: 100
    },
    paymentMethod: "wallet",
    forcePaymentResult: null,
    clients
  });

  const res = await orchestrator.execute();

  assert.equal(res.status, "confirmed");
  assert.ok(couponReserved);
  assert.ok(couponApplied);
  assert.ok(inventoryReserved);
  assert.ok(inventoryConfirmed);
  assert.ok(walletHeld);
  assert.ok(walletDebited);
  assert.ok(paymentAuthorized);
  assert.ok(paymentCaptured);
});

test("Order Saga — compensation releases reserved resources on payment decline", async () => {
  let couponReleased = false;
  let inventoryReleased = false;
  let walletReleased = false;

  const clients = {
    couponClient: {
      async post(url) {
        if (url.includes("reserve")) return { data: { reservationId: "c-1" } };
        if (url.includes("release")) { couponReleased = true; return { data: {} }; }
      }
    },
    inventoryClient: {
      async post(url) {
        if (url.includes("reserve")) return { data: { reservationId: "i-1" } };
        if (url.includes("release")) { inventoryReleased = true; return { data: {} }; }
      }
    },
    walletClient: {
      async post(url) {
        if (url.includes("hold")) return { data: { holdId: "w-1" } };
        if (url.includes("release")) { walletReleased = true; return { data: {} }; }
      }
    },
    loyaltyClient: {
      async post() { return { data: {} }; }
    },
    paymentClient: {
      async post(url) {
        if (url.includes("authorize")) { return { data: { payment: { paymentId: "p-1", status: "declined" } } }; }
      }
    }
  };

  const orchestrator = new OrderSagaOrchestrator({
    orderId: "order-1",
    userId: "user-1",
    tenantId: "t1",
    cart: {
      couponCode: "SAVE10",
      items: [{ productId: "prod-1", quantity: 2 }],
      totalAmount: 100
    },
    paymentMethod: "wallet",
    forcePaymentResult: "failure",
    clients
  });

  const res = await orchestrator.execute();

  assert.equal(res.status, "failed");
  assert.ok(couponReleased);
  assert.ok(inventoryReleased);
  assert.ok(walletReleased);
});

test("Saga Recovery Sweep — compensates stuck pending orders", async () => {
  const db = makeDb([
    { id: "order-1", user_id: "user-1", status: "pending", total_amount: 100, currency: "USD", tenant_id: "t1" }
  ]);

  let walletReleased = false;
  let inventoryReleased = false;
  let couponReleased = false;

  const clients = {
    couponClient: {
      async post(url) {
        if (url.includes("release")) { couponReleased = true; return { data: {} }; }
      }
    },
    inventoryClient: {
      async post(url) {
        if (url.includes("release")) { inventoryReleased = true; return { data: {} }; }
      }
    },
    walletClient: {
      async post(url) {
        if (url.includes("release")) { walletReleased = true; return { data: {} }; }
      }
    },
    loyaltyClient: {
      async post(url) {
        if (url.includes("release")) return { data: {} };
      }
    }
  };

  const count = await runSagaRecoverySweep(db, clients, mockLogger);

  assert.equal(count, 1);
  assert.equal(db._orders[0].status, "failed");
  assert.ok(walletReleased);
  assert.ok(inventoryReleased);
  assert.ok(couponReleased);
  assert.ok(db._committed());
});
