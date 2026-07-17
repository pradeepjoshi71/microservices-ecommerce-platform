/**
 * Integration test: Fault-injection — one test per R6 Failure Matrix row.
 *
 * Each test injects a failure at a precise saga step and asserts:
 *   1. The saga returns { status: "failed" } (or "pending_verification" for R6-6).
 *   2. Exactly the correct compensating actions fired.
 *   3. No step after the failure point was called.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { OrderSagaOrchestrator } from "../../src/services/saga/order-saga.js";

// ─── Stub factories ──────────────────────────────────────────────────────────

function makeCoupon({ failOn } = {}) {
  const c = { reserve: 0, apply: 0, release: 0 };
  return {
    calls: c,
    async post(url) {
      if (url.includes("reserve")) {
        if (failOn === "reserve") throw new Error("[stub] coupon reserve failure");
        c.reserve++;
        return { data: { reservationId: "c-res" } };
      }
      if (url.includes("apply")) { c.apply++; return { data: {} }; }
      if (url.includes("release")) { c.release++; return { data: {} }; }
    }
  };
}

function makeInventory({ failOn } = {}) {
  const c = { reserve: 0, confirm: 0, release: 0 };
  return {
    calls: c,
    async post(url) {
      if (url.includes("reserve")) {
        if (failOn === "reserve") throw new Error("[stub] inventory reserve failure");
        c.reserve++;
        return { data: { reservationId: "i-res" } };
      }
      if (url.includes("confirm")) {
        if (failOn === "confirm") throw new Error("[stub] inventory confirm failure");
        c.confirm++;
        return { data: {} };
      }
      if (url.includes("release")) { c.release++; return { data: {} }; }
    }
  };
}

function makeWallet({ failOn } = {}) {
  const c = { hold: 0, debit: 0, release: 0 };
  return {
    calls: c,
    async post(url) {
      if (url.includes("hold")) {
        if (failOn === "hold") throw new Error("[stub] wallet hold failure");
        c.hold++;
        return { data: { holdId: "w-hold" } };
      }
      if (url.includes("debit")) { c.debit++; return { data: {} }; }
      if (url.includes("release")) { c.release++; return { data: {} }; }
    }
  };
}

function makePayment({ authStatus = "approved", captureStatus = "captured" } = {}) {
  const c = { authorize: 0, capture: 0 };
  return {
    calls: c,
    async post(url) {
      if (url.includes("authorize")) {
        c.authorize++;
        return { data: { payment: { paymentId: "p-1", status: authStatus } } };
      }
      if (url.includes("capture")) {
        c.capture++;
        return { data: { payment: { paymentId: "p-1", status: captureStatus } } };
      }
    }
  };
}

function makeLoyalty() {
  return { async post() { return { data: {} }; } };
}

function baseCart() {
  return {
    couponCode: "PROMO",
    items: [{ productId: "p1", sku: "S1", name: "Item", unitPrice: 10, quantity: 1 }],
    totalAmount: 9,
    currency: "USD"
  };
}

function build(clients, extra = {}) {
  return new OrderSagaOrchestrator({
    orderId: `order-fi-${Date.now()}-${Math.random()}`,
    userId: "u-1",
    tenantId: "t-1",
    cart: baseCart(),
    paymentMethod: "wallet",
    forcePaymentResult: null,
    clients,
    ...extra
  });
}

// ─── R6 Failure Matrix Tests ─────────────────────────────────────────────────

test("R6-1 — coupon reserve fails: saga fails, nothing released", async () => {
  const coupon = makeCoupon({ failOn: "reserve" });
  const inventory = makeInventory();
  const wallet = makeWallet();

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: makePayment() });
  const res = await o.execute();

  assert.equal(res.status, "failed");
  // Nothing was reserved, so nothing to release
  assert.equal(inventory.calls.reserve, 0, "inventory should not have been called");
  assert.equal(wallet.calls.hold, 0, "wallet should not have been called");
  assert.equal(coupon.calls.release, 0, "coupon release should not be called (never reserved)");
  assert.equal(inventory.calls.release, 0, "inventory release should not be called");
  assert.equal(wallet.calls.release, 0, "wallet release should not be called");
});

test("R6-2 — inventory reserve fails: coupon is released", async () => {
  const coupon = makeCoupon();
  const inventory = makeInventory({ failOn: "reserve" });
  const wallet = makeWallet();

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: makePayment() });
  const res = await o.execute();

  assert.equal(res.status, "failed");
  assert.equal(coupon.calls.reserve, 1, "coupon should have been reserved");
  assert.equal(coupon.calls.release, 1, "coupon should be released on compensation");
  assert.equal(wallet.calls.hold, 0, "wallet should not have been called");
  assert.equal(inventory.calls.release, 0, "inventory release should not fire (was never reserved)");
});

test("R6-3 — wallet hold fails: coupon + inventory released", async () => {
  const coupon = makeCoupon();
  const inventory = makeInventory();
  const wallet = makeWallet({ failOn: "hold" });

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: makePayment() });
  const res = await o.execute();

  assert.equal(res.status, "failed");
  assert.equal(coupon.calls.release, 1, "coupon should be released");
  assert.equal(inventory.calls.release, 1, "inventory should be released");
  assert.equal(wallet.calls.release, 0, "wallet release should not fire (hold was never created)");
});

test("R6-4 — payment authorize declined: coupon + inventory + wallet released", async () => {
  const coupon = makeCoupon();
  const inventory = makeInventory();
  const wallet = makeWallet();
  const payment = makePayment({ authStatus: "declined" });

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: payment });
  const res = await o.execute();

  assert.equal(res.status, "failed");
  assert.equal(payment.calls.authorize, 1, "authorize should have been attempted");
  assert.equal(payment.calls.capture, 0, "capture should not be called after declined auth");
  assert.equal(coupon.calls.release, 1, "coupon should be released");
  assert.equal(inventory.calls.release, 1, "inventory should be released");
  assert.equal(wallet.calls.release, 1, "wallet hold should be released");
  // Nothing confirmed/applied
  assert.equal(coupon.calls.apply, 0);
  assert.equal(inventory.calls.confirm, 0);
  assert.equal(wallet.calls.debit, 0);
});

test("R6-5 — payment capture fails: coupon + inventory + wallet released", async () => {
  const coupon = makeCoupon();
  const inventory = makeInventory();
  const wallet = makeWallet();
  const payment = makePayment({ authStatus: "approved", captureStatus: "failed" });

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: payment });
  const res = await o.execute();

  assert.equal(res.status, "failed");
  assert.equal(payment.calls.authorize, 1);
  assert.equal(payment.calls.capture, 1);
  assert.equal(coupon.calls.release, 1, "coupon should be released after capture failure");
  assert.equal(inventory.calls.release, 1, "inventory should be released");
  assert.equal(wallet.calls.release, 1, "wallet should be released");
  assert.equal(coupon.calls.apply, 0);
  assert.equal(inventory.calls.confirm, 0);
  assert.equal(wallet.calls.debit, 0);
});

test("R6-6 — payment capture pending_verification: saga returns pending_verification, no compensation", async () => {
  const coupon = makeCoupon();
  const inventory = makeInventory();
  const wallet = makeWallet();
  const payment = makePayment({ authStatus: "approved", captureStatus: "pending_verification" });

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: payment });
  const res = await o.execute();

  assert.equal(res.status, "pending_verification", "saga should surface ambiguous state, not fail");
  assert.equal(res.paymentId, "p-1");
  // No compensation on ambiguous capture
  assert.equal(coupon.calls.release, 0, "coupon should NOT be released for ambiguous capture");
  assert.equal(inventory.calls.release, 0, "inventory should NOT be released");
  assert.equal(wallet.calls.release, 0, "wallet should NOT be released");
});

test("R6-7 — inventory confirm throws post-payment: saga fails, compensation runs", async () => {
  const coupon = makeCoupon();
  const inventory = makeInventory({ failOn: "confirm" });
  const wallet = makeWallet();
  const payment = makePayment({ authStatus: "approved", captureStatus: "captured" });

  const o = build({ couponClient: coupon, inventoryClient: inventory, walletClient: wallet, loyaltyClient: makeLoyalty(), paymentClient: payment });
  const res = await o.execute();

  assert.equal(res.status, "failed");
  // Payment already done — compensation cannot undo a captured payment, but holds should be released
  assert.equal(coupon.calls.release, 1, "coupon should be released");
  assert.equal(inventory.calls.release, 1, "inventory should be released");
  assert.equal(wallet.calls.release, 1, "wallet hold should be released");
  // Confirm was attempted
  assert.equal(inventory.calls.confirm, 0, "confirm throw means count stays 0 (threw before increment)");
});
