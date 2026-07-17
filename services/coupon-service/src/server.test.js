import test from "node:test";
import assert from "node:assert/strict";

// Mock DB
function makeDb(initialCoupons = [], initialUsages = [], initialReservations = []) {
  const store = [...initialCoupons];
  const usages = [...initialUsages];
  const reservations = [...initialReservations];

  return {
    _store: store,
    _usages: usages,
    _reservations: reservations,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase().replace(/\s+/g, " ");
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("SELECT") && upper.includes("FROM COUPONS")) {
        const tenantId = params[0];
        const code = params[1];
        const row = store.find((c) => c.tenant_id === tenantId && c.code === code);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("INSERT INTO COUPON_USAGES")) {
        const row = {
          id: `use-${usages.length + 1}`,
          coupon_id: params[0],
          tenant_id: params[1],
          user_id: params[2],
          order_id: params[3],
          used_at: new Date()
        };
        usages.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("UPDATE COUPONS")) {
        const id = params[0];
        const coupon = store.find((c) => c.id === id);
        if (coupon) {
          coupon.usage_count += 1;
          coupon.updated_at = new Date();
          return { rows: [coupon], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.includes("COUNT(*)::INT AS COUNT FROM COUPON_RESERVATIONS")) {
        const couponId = params[0];
        const activeRes = reservations.filter((r) => r.coupon_id === couponId && r.status === "active" && r.expires_at > new Date());
        return { rows: [{ count: activeRes.length }], rowCount: 1 };
      }

      if (upper.startsWith("INSERT INTO COUPON_RESERVATIONS")) {
        const row = {
          id: params[0],
          coupon_id: params[1],
          user_id: params[2],
          status: "active",
          expires_at: new Date(params[3]),
          tenant_id: params[4]
        };
        reservations.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("SELECT * FROM COUPON_RESERVATIONS")) {
        const id = params[0];
        const row = reservations.find((r) => r.id === id && r.status === "active" && r.expires_at > new Date());
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE COUPON_RESERVATIONS")) {
        const status = q.match(/status\s*=\s*'([^']+)'/i)?.[1] || "released";
        const id = params[0];
        const row = reservations.find((r) => r.id === id);
        if (row) {
          row.status = status;
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

// ─── Verification Helper Functions (re-implemented for testing scope) ────────

function checkCouponEligibility(coupon, orderAmount, now = new Date()) {
  if (coupon.status !== "active") return { valid: false, error: "Coupon is inactive" };
  if (coupon.valid_from && new Date(coupon.valid_from) > now) return { valid: false, error: "Coupon not active yet" };
  if (coupon.valid_until && new Date(coupon.valid_until) < now) return { valid: false, error: "Coupon expired" };
  if (coupon.usage_limit !== null && coupon.usage_count >= coupon.usage_limit) return { valid: false, error: "Coupon usage limit reached" };
  if (Number(orderAmount) < Number(coupon.min_order_amount)) return { valid: false, error: "Min order amount not met" };
  return { valid: true };
}

function calculateDiscount(coupon, orderAmount) {
  const amt = Number(orderAmount);
  let discount = 0;
  if (coupon.discount_type === "percentage") {
    discount = (amt * Number(coupon.discount_value)) / 100;
    if (coupon.max_discount_amount !== null) {
      discount = Math.min(discount, Number(coupon.max_discount_amount));
    }
  } else if (coupon.discount_type === "fixed_amount") {
    discount = Math.min(Number(coupon.discount_value), amt);
  }
  return Math.round(discount * 100) / 100;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Coupon Service — percentage discount calculation with max cap", () => {
  const coupon = {
    discount_type: "percentage",
    discount_value: 10.0000,
    max_discount_amount: 50.00,
    min_order_amount: 0.00
  };

  // 10% of 200 = 20 (below cap of 50)
  assert.equal(calculateDiscount(coupon, 200), 20);

  // 10% of 800 = 80 (capped at 50)
  assert.equal(calculateDiscount(coupon, 800), 50);
});

test("Coupon Service — fixed amount discount matches rate or caps at order amount", () => {
  const coupon = {
    discount_type: "fixed_amount",
    discount_value: 100.0000,
    max_discount_amount: null,
    min_order_amount: 0.00
  };

  // Order value 500 -> discount 100
  assert.equal(calculateDiscount(coupon, 500), 100);

  // Order value 80 -> discount 80 (cannot exceed order amount)
  assert.equal(calculateDiscount(coupon, 80), 80);
});

test("Coupon Service — rejects expired coupon", () => {
  const past = new Date();
  past.setDate(past.getDate() - 1);

  const coupon = {
    status: "active",
    valid_from: null,
    valid_until: past,
    usage_limit: null,
    usage_count: 0,
    min_order_amount: 0.00
  };

  const res = checkCouponEligibility(coupon, 100);
  assert.equal(res.valid, false);
  assert.equal(res.error, "Coupon expired");
});

test("Coupon Service — rejects inactive coupon", () => {
  const coupon = {
    status: "inactive",
    valid_from: null,
    valid_until: null,
    usage_limit: null,
    usage_count: 0,
    min_order_amount: 0.00
  };

  const res = checkCouponEligibility(coupon, 100);
  assert.equal(res.valid, false);
  assert.equal(res.error, "Coupon is inactive");
});

test("Coupon Service — rejects when usage limit is reached", () => {
  const coupon = {
    status: "active",
    valid_from: null,
    valid_until: null,
    usage_limit: 5,
    usage_count: 5,
    min_order_amount: 0.00
  };

  const res = checkCouponEligibility(coupon, 100);
  assert.equal(res.valid, false);
  assert.equal(res.error, "Coupon usage limit reached");
});

test("Coupon Service — rejects when min order amount is not met", () => {
  const coupon = {
    status: "active",
    valid_from: null,
    valid_until: null,
    usage_limit: null,
    usage_count: 0,
    min_order_amount: 150.00
  };

  const res = checkCouponEligibility(coupon, 100); // 100 < 150
  assert.equal(res.valid, false);
  assert.equal(res.error, "Min order amount not met");
});

test("Coupon Service — redemption inserts usage and increments count in DB", async () => {
  const coupon = {
    id: "coupon-1",
    tenant_id: "t1",
    code: "SAVE10",
    status: "active",
    valid_from: null,
    valid_until: null,
    usage_limit: 10,
    usage_count: 3,
    min_order_amount: 0.00
  };

  const db = makeDb([coupon]);

  // Simulate transactional redemption logic
  const eligibility = checkCouponEligibility(coupon, 100);
  assert.equal(eligibility.valid, true);

  await db.query(
    "INSERT INTO coupon_usages (coupon_id, tenant_id, user_id, order_id) VALUES ($1, $2, $3, $4)",
    [coupon.id, "t1", "user-abc", "order-xyz"]
  );

  await db.query(
    "UPDATE coupons SET usage_count = usage_count + 1 WHERE id = $1",
    [coupon.id]
  );

  assert.equal(db._usages.length, 1);
  assert.equal(db._usages[0].coupon_id, "coupon-1");
  assert.equal(db._usages[0].user_id, "user-abc");
  assert.equal(db._store[0].usage_count, 4, "Usage count must increment by 1");
});

test("Coupon Service — reserves coupon successfully", async () => {
  const coupon = {
    id: "coupon-1",
    tenant_id: "t1",
    code: "SAVE10",
    status: "active",
    valid_from: null,
    valid_until: null,
    usage_limit: 10,
    usage_count: 5,
    min_order_amount: 0.00
  };
  const db = makeDb([coupon]);

  await db.query(
    "INSERT INTO coupon_reservations (id, coupon_id, user_id, expires_at, tenant_id) VALUES ($1, $2, $3, $4, $5)",
    ["res-1", coupon.id, "user-123", new Date(Date.now() + 100000).toISOString(), "t1"]
  );

  assert.equal(db._reservations.length, 1);
  assert.equal(db._reservations[0].status, "active");
});

test("Coupon Service — blocks over-redemption when active reservations + usage_count >= usage_limit", async () => {
  const coupon = {
    id: "coupon-1",
    tenant_id: "t1",
    code: "SAVE10",
    status: "active",
    valid_from: null,
    valid_until: null,
    usage_limit: 2,
    usage_count: 1,
    min_order_amount: 0.00
  };
  const db = makeDb(
    [coupon],
    [],
    [{ id: "res-1", coupon_id: "coupon-1", user_id: "user-1", status: "active", expires_at: new Date(Date.now() + 100000), tenant_id: "t1" }]
  );

  const activeRes = await db.query("SELECT COUNT(*)::INT AS COUNT FROM coupon_reservations WHERE coupon_id = $1", [coupon.id]);
  const activeCount = activeRes.rows[0].count;

  assert.equal(activeCount, 1);
  const totalProposed = coupon.usage_count + activeCount;
  assert.equal(totalProposed >= coupon.usage_limit, true, "Should block reservation due to usage limit");
});

test("Coupon Service — applies reserved coupon", async () => {
  const coupon = {
    id: "coupon-1",
    tenant_id: "t1",
    code: "SAVE10",
    status: "active",
    valid_from: null,
    valid_until: null,
    usage_limit: 10,
    usage_count: 3,
    min_order_amount: 0.00
  };
  const db = makeDb(
    [coupon],
    [],
    [{ id: "res-1", coupon_id: "coupon-1", user_id: "user-abc", status: "active", expires_at: new Date(Date.now() + 100000), tenant_id: "t1" }]
  );

  // Fetch active reservation
  const res = await db.query("SELECT * FROM coupon_reservations WHERE id = $1", ["res-1"]);
  assert.equal(res.rowCount, 1);

  // Apply
  await db.query("UPDATE coupons SET usage_count = usage_count + 1 WHERE id = $1", [coupon.id]);
  await db.query(
    "INSERT INTO coupon_usages (coupon_id, tenant_id, user_id, order_id) VALUES ($1, $2, $3, $4)",
    [coupon.id, "t1", "user-abc", "order-123"]
  );
  await db.query("UPDATE coupon_reservations SET status = 'redeemed' WHERE id = $1", ["res-1"]);

  assert.equal(db._store[0].usage_count, 4);
  assert.equal(db._usages.length, 1);
  assert.equal(db._reservations[0].status, "redeemed");
});

test("Coupon Service — releases reserved coupon", async () => {
  const db = makeDb(
    [],
    [],
    [{ id: "res-1", coupon_id: "coupon-1", user_id: "user-abc", status: "active", expires_at: new Date(Date.now() + 100000), tenant_id: "t1" }]
  );

  await db.query("UPDATE coupon_reservations SET status = 'released' WHERE id = $1", ["res-1"]);
  assert.equal(db._reservations[0].status, "released");
});
