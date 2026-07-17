/**
 * Load test: Concurrency & race — N concurrent sagas vs. capped shared resources.
 *
 * Shared in-memory stores enforce hard limits:
 *   - inventoryCap: maximum units that can be reserved across all concurrent sagas.
 *   - couponCap: maximum redemptions for a single coupon code.
 *
 * Tests fire Promise.allSettled over all orchestrators, then assert:
 *   - confirmedCount ≤ inventoryCap  (no overselling)
 *   - couponUsedCount ≤ couponCap    (no over-redemption)
 *   - confirmedCount + failedCount === N  (no lost requests, no hung promises)
 *
 * The stores use a simple in-process mutex (serial async queue) that simulates
 * the database-level locking that production code relies on.  This is sufficient
 * to expose race conditions in the orchestration logic without requiring a live DB.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { OrderSagaOrchestrator } from "../../src/services/saga/order-saga.js";

// ─── Thread-safe in-process store helpers ────────────────────────────────────
// Uses a lock queue to serialise writes, mimicking FOR UPDATE row-level locking.

function makeMutex() {
  let chain = Promise.resolve();
  return function lock(fn) {
    chain = chain.then(fn);
    return chain;
  };
}

function makeInventoryStore(cap) {
  const lock = makeMutex();
  let available = cap;
  const reservations = new Map(); // reservationId → qty

  return {
    get available() { return available; },
    get reserved() { return cap - available; },

    async post(url, body) {
      if (url.includes("reserve")) {
        return lock(() => {
          const needed = body.items.reduce((s, i) => s + i.quantity, 0);
          if (available < needed) throw new Error("Inventory insufficient");
          available -= needed;
          const id = randomUUID();
          reservations.set(id, needed);
          return { data: { reservationId: id } };
        });
      }
      if (url.includes("confirm")) {
        return lock(() => ({ data: {} }));
      }
      if (url.includes("release")) {
        return lock(() => {
          const qty = reservations.get(body.reservationId) ?? 0;
          available += qty;
          reservations.delete(body.reservationId);
          return { data: {} };
        });
      }
    }
  };
}

function makeCouponStore(cap) {
  const lock = makeMutex();
  let used = 0;
  const reservations = new Set();

  return {
    get used() { return used; },

    async post(url, body) {
      if (url.includes("reserve")) {
        return lock(() => {
          // Count confirmed uses + active reservations against cap
          if (used + reservations.size >= cap) throw new Error("Coupon limit reached");
          const id = randomUUID();
          reservations.add(id);
          return { data: { reservationId: id } };
        });
      }
      if (url.includes("apply")) {
        return lock(() => {
          reservations.delete(body.reservationId);
          used++;
          return { data: {} };
        });
      }
      if (url.includes("release")) {
        return lock(() => {
          reservations.delete(body.reservationId);
          return { data: {} };
        });
      }
    }
  };
}

function makeWalletStore() {
  return {
    async post(url) {
      if (url.includes("hold")) return { data: { holdId: randomUUID() } };
      if (url.includes("debit")) return { data: {} };
      if (url.includes("release")) return { data: {} };
    }
  };
}

function makePaymentStore() {
  return {
    async post(url) {
      if (url.includes("authorize")) return { data: { payment: { paymentId: randomUUID(), status: "approved" } } };
      if (url.includes("capture")) return { data: { payment: { paymentId: randomUUID(), status: "captured" } } };
    }
  };
}

function makeLoyalty() {
  return { async post() { return { data: {} }; } };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildSaga(orderId, inventoryStore, couponStore, walletStore, paymentStore) {
  return new OrderSagaOrchestrator({
    orderId,
    userId: `user-${orderId}`,
    tenantId: "tenant-load",
    cart: {
      couponCode: "RACE",
      items: [{ productId: "prod-limited", sku: "LTD", name: "Limited Item", unitPrice: 50, quantity: 1 }],
      totalAmount: 50,
      currency: "USD"
    },
    paymentMethod: "wallet",
    forcePaymentResult: null,
    clients: {
      couponClient: couponStore,
      inventoryClient: inventoryStore,
      walletClient: walletStore,
      loyaltyClient: makeLoyalty(),
      paymentClient: paymentStore
    }
  });
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Race — 10 concurrent checkouts against 5-unit inventory cap: no overselling", async () => {
  const CONCURRENCY = 10;
  const INVENTORY_CAP = 5;
  const COUPON_CAP = 100; // uncapped for this test

  const inventoryStore = makeInventoryStore(INVENTORY_CAP);
  const couponStore = makeCouponStore(COUPON_CAP);
  const walletStore = makeWalletStore();
  const paymentStore = makePaymentStore();

  const results = await Promise.allSettled(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      buildSaga(`order-race-inv-${i}`, inventoryStore, couponStore, walletStore, paymentStore).execute()
    )
  );

  const confirmed = results.filter(r => r.status === "fulfilled" && r.value.status === "confirmed").length;
  const failed = results.filter(r =>
    r.status === "rejected" ||
    (r.status === "fulfilled" && r.value.status === "failed")
  ).length;

  assert.ok(confirmed <= INVENTORY_CAP,
    `Overselling detected: ${confirmed} orders confirmed but cap is ${INVENTORY_CAP}`);
  assert.equal(confirmed + failed, CONCURRENCY,
    `Lost requests: confirmed(${confirmed}) + failed(${failed}) ≠ ${CONCURRENCY}`);
  assert.ok(inventoryStore.available >= 0,
    `Inventory went negative: ${inventoryStore.available}`);
});

test("Race — 15 concurrent checkouts against 3-coupon cap: no over-redemption", async () => {
  const CONCURRENCY = 15;
  const INVENTORY_CAP = 100; // uncapped
  const COUPON_CAP = 3;

  const inventoryStore = makeInventoryStore(INVENTORY_CAP);
  const couponStore = makeCouponStore(COUPON_CAP);
  const walletStore = makeWalletStore();
  const paymentStore = makePaymentStore();

  const results = await Promise.allSettled(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      buildSaga(`order-race-cpn-${i}`, inventoryStore, couponStore, walletStore, paymentStore).execute()
    )
  );

  const confirmed = results.filter(r => r.status === "fulfilled" && r.value.status === "confirmed").length;
  const failed = results.filter(r =>
    r.status === "rejected" ||
    (r.status === "fulfilled" && r.value.status === "failed")
  ).length;

  assert.ok(couponStore.used <= COUPON_CAP,
    `Over-redemption detected: coupon used ${couponStore.used} times, cap is ${COUPON_CAP}`);
  assert.equal(confirmed + failed, CONCURRENCY,
    `Lost requests: confirmed(${confirmed}) + failed(${failed}) ≠ ${CONCURRENCY}`);
});

test("Race — dual cap: 8 concurrent vs 4-unit inventory + 3-coupon cap", async () => {
  const CONCURRENCY = 8;
  const INVENTORY_CAP = 4;
  const COUPON_CAP = 3;

  const inventoryStore = makeInventoryStore(INVENTORY_CAP);
  const couponStore = makeCouponStore(COUPON_CAP);
  const walletStore = makeWalletStore();
  const paymentStore = makePaymentStore();

  const results = await Promise.allSettled(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      buildSaga(`order-race-dual-${i}`, inventoryStore, couponStore, walletStore, paymentStore).execute()
    )
  );

  const confirmed = results.filter(r => r.status === "fulfilled" && r.value.status === "confirmed").length;
  const failed = results.filter(r =>
    r.status === "rejected" ||
    (r.status === "fulfilled" && r.value.status === "failed")
  ).length;

  // Both caps must hold simultaneously
  assert.ok(confirmed <= Math.min(INVENTORY_CAP, COUPON_CAP),
    `Cap breach: ${confirmed} confirmed, effective cap is min(${INVENTORY_CAP}, ${COUPON_CAP})`);
  assert.ok(couponStore.used <= COUPON_CAP,
    `Coupon over-redeemed: used=${couponStore.used}, cap=${COUPON_CAP}`);
  assert.ok(inventoryStore.available >= 0,
    `Inventory went negative: ${inventoryStore.available}`);
  assert.equal(confirmed + failed, CONCURRENCY,
    `Lost requests detected`);
});

test("Race — no inventory available: all concurrent sagas compensate cleanly", async () => {
  const CONCURRENCY = 5;
  const INVENTORY_CAP = 0; // nothing available

  const inventoryStore = makeInventoryStore(INVENTORY_CAP);
  const couponStore = makeCouponStore(100);
  const walletStore = makeWalletStore();
  const paymentStore = makePaymentStore();

  const results = await Promise.allSettled(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      buildSaga(`order-race-empty-${i}`, inventoryStore, couponStore, walletStore, paymentStore).execute()
    )
  );

  const confirmed = results.filter(r => r.status === "fulfilled" && r.value.status === "confirmed").length;

  assert.equal(confirmed, 0, "No orders should confirm when inventory is zero");
  assert.equal(couponStore.used, 0, "No coupon should be applied when inventory blocks checkout");
});
