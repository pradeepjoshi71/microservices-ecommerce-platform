/**
 * Integration test: Full saga happy-path end-to-end.
 *
 * All downstream service calls are handled by in-process stubs.
 * No live HTTP, database, or message broker required.
 *
 * Scenario:
 *   - Cart with one coupon code, one product (qty 2), wallet payment method.
 *   - Every stub succeeds.
 *   - Asserts every saga step fired and the orchestrator returns "confirmed".
 */

import test from "node:test";
import assert from "node:assert/strict";
import { OrderSagaOrchestrator } from "../../src/services/saga/order-saga.js";

// ─── Stub factory helpers ────────────────────────────────────────────────────

function makeCouponClient({ fail } = {}) {
  const calls = { reserve: 0, apply: 0, release: 0 };
  return {
    calls,
    async post(url, body) {
      if (url.includes("reserve")) {
        if (fail === "reserve") throw new Error("coupon reserve failed");
        calls.reserve++;
        return { data: { reservationId: "coupon-res-1" } };
      }
      if (url.includes("apply")) {
        calls.apply++;
        return { data: {} };
      }
      if (url.includes("release")) {
        calls.release++;
        return { data: {} };
      }
    }
  };
}

function makeInventoryClient({ fail } = {}) {
  const calls = { reserve: 0, confirm: 0, release: 0 };
  return {
    calls,
    async post(url, body) {
      if (url.includes("reserve")) {
        if (fail === "reserve") throw new Error("inventory reserve failed");
        calls.reserve++;
        return { data: { reservationId: "inv-res-1" } };
      }
      if (url.includes("confirm")) {
        if (fail === "confirm") throw new Error("inventory confirm failed");
        calls.confirm++;
        return { data: {} };
      }
      if (url.includes("release")) {
        calls.release++;
        return { data: {} };
      }
    }
  };
}

function makeWalletClient({ fail } = {}) {
  const calls = { hold: 0, debit: 0, release: 0 };
  return {
    calls,
    async post(url, body) {
      if (url.includes("hold")) {
        if (fail === "hold") throw new Error("wallet hold failed");
        calls.hold++;
        return { data: { holdId: "wallet-hold-1" } };
      }
      if (url.includes("debit")) {
        calls.debit++;
        return { data: {} };
      }
      if (url.includes("release")) {
        calls.release++;
        return { data: {} };
      }
    }
  };
}

function makeLoyaltyClient() {
  const calls = { hold: 0, redeem: 0, release: 0 };
  return {
    calls,
    async post(url) {
      if (url.includes("hold")) { calls.hold++; return { data: { holdId: "loyalty-hold-1" } }; }
      if (url.includes("redeem")) { calls.redeem++; return { data: {} }; }
      if (url.includes("release")) { calls.release++; return { data: {} }; }
    }
  };
}

function makePaymentClient({ authStatus = "approved", captureStatus = "captured" } = {}) {
  const calls = { authorize: 0, capture: 0 };
  return {
    calls,
    async post(url, body) {
      if (url.includes("authorize")) {
        calls.authorize++;
        return { data: { payment: { paymentId: "pay-1", status: authStatus } } };
      }
      if (url.includes("capture")) {
        calls.capture++;
        return { data: { payment: { paymentId: "pay-1", status: captureStatus } } };
      }
    }
  };
}

function makeOrchestrator(overrides = {}) {
  const defaults = {
    orderId: "order-integration-1",
    userId: "user-1",
    tenantId: "tenant-1",
    cart: {
      couponCode: "SAVE10",
      items: [{ productId: "prod-1", sku: "SKU-A", name: "Widget", unitPrice: 50, quantity: 2 }],
      totalAmount: 90,
      currency: "USD"
    },
    paymentMethod: "wallet",
    forcePaymentResult: null,
    clients: {
      couponClient: makeCouponClient(),
      inventoryClient: makeInventoryClient(),
      walletClient: makeWalletClient(),
      loyaltyClient: makeLoyaltyClient(),
      paymentClient: makePaymentClient()
    }
  };

  const merged = { ...defaults, ...overrides };
  if (overrides.clients) {
    merged.clients = { ...defaults.clients, ...overrides.clients };
  }
  return { orchestrator: new OrderSagaOrchestrator(merged), clients: merged.clients };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

test("Happy path — saga completes all steps and returns confirmed", async () => {
  const couponClient = makeCouponClient();
  const inventoryClient = makeInventoryClient();
  const walletClient = makeWalletClient();
  const loyaltyClient = makeLoyaltyClient();
  const paymentClient = makePaymentClient();

  const orchestrator = new OrderSagaOrchestrator({
    orderId: "order-hp-1",
    userId: "user-1",
    tenantId: "tenant-1",
    cart: {
      couponCode: "SAVE10",
      items: [{ productId: "prod-1", sku: "SKU-A", name: "Widget", unitPrice: 50, quantity: 2 }],
      totalAmount: 90,
      currency: "USD"
    },
    paymentMethod: "wallet",
    forcePaymentResult: null,
    clients: { couponClient, inventoryClient, walletClient, loyaltyClient, paymentClient }
  });

  const result = await orchestrator.execute();

  // Final result
  assert.equal(result.status, "confirmed");
  assert.equal(result.paymentId, "pay-1");

  // Every step called exactly once
  assert.equal(couponClient.calls.reserve, 1, "coupon should be reserved");
  assert.equal(inventoryClient.calls.reserve, 1, "inventory should be reserved");
  assert.equal(walletClient.calls.hold, 1, "wallet hold should be created");
  assert.equal(paymentClient.calls.authorize, 1, "payment should be authorized");
  assert.equal(paymentClient.calls.capture, 1, "payment should be captured");
  assert.equal(couponClient.calls.apply, 1, "coupon should be applied");
  assert.equal(inventoryClient.calls.confirm, 1, "inventory should be confirmed");
  assert.equal(walletClient.calls.debit, 1, "wallet should be debited");

  // No compensation calls
  assert.equal(couponClient.calls.release, 0, "coupon should not be released");
  assert.equal(inventoryClient.calls.release, 0, "inventory should not be released");
  assert.equal(walletClient.calls.release, 0, "wallet should not be released");
});

test("Happy path — loyalty payment method debits loyalty instead of wallet", async () => {
  const loyaltyClient = makeLoyaltyClient();
  const walletClient = makeWalletClient();
  const paymentClient = makePaymentClient();

  const orchestrator = new OrderSagaOrchestrator({
    orderId: "order-hp-loyalty",
    userId: "user-2",
    tenantId: "tenant-1",
    cart: {
      items: [{ productId: "prod-2", sku: "SKU-B", name: "Gadget", unitPrice: 20, quantity: 1 }],
      totalAmount: 20,
      currency: "USD"
    },
    paymentMethod: "loyalty",
    forcePaymentResult: null,
    clients: {
      couponClient: makeCouponClient(),
      inventoryClient: makeInventoryClient(),
      walletClient,
      loyaltyClient,
      paymentClient
    }
  });

  const result = await orchestrator.execute();

  assert.equal(result.status, "confirmed");
  assert.equal(loyaltyClient.calls.hold, 1, "loyalty hold should be created");
  assert.equal(loyaltyClient.calls.redeem, 1, "loyalty should be redeemed");
  assert.equal(walletClient.calls.hold, 0, "wallet should NOT be touched");
  assert.equal(walletClient.calls.debit, 0, "wallet should NOT be debited");
});

test("Happy path — no coupon in cart skips coupon steps", async () => {
  const couponClient = makeCouponClient();
  const paymentClient = makePaymentClient();

  const orchestrator = new OrderSagaOrchestrator({
    orderId: "order-hp-nocoupon",
    userId: "user-3",
    tenantId: "tenant-1",
    cart: {
      items: [{ productId: "prod-3", sku: "SKU-C", name: "Thing", unitPrice: 10, quantity: 1 }],
      totalAmount: 10,
      currency: "USD"
    },
    paymentMethod: "wallet",
    forcePaymentResult: null,
    clients: {
      couponClient,
      inventoryClient: makeInventoryClient(),
      walletClient: makeWalletClient(),
      loyaltyClient: makeLoyaltyClient(),
      paymentClient
    }
  });

  const result = await orchestrator.execute();

  assert.equal(result.status, "confirmed");
  assert.equal(couponClient.calls.reserve, 0, "coupon should not be reserved when absent");
  assert.equal(couponClient.calls.apply, 0, "coupon should not be applied when absent");
  assert.equal(paymentClient.calls.authorize, 1);
  assert.equal(paymentClient.calls.capture, 1);
});
