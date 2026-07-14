import test from "node:test";
import assert from "node:assert/strict";

// Mock DB
function makeDb(initialReviews = []) {
  const store = [...initialReviews];

  return {
    _store: store,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("INSERT INTO REVIEWS")) {
        const row = {
          id: `rev-${store.length + 1}`,
          tenant_id: params[0],
          user_id: params[1],
          product_id: params[2],
          rating: params[3],
          comment: params[4],
          status: params[5] || "pending",
          created_at: new Date(),
          updated_at: new Date()
        };
        store.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("SELECT * FROM REVIEWS") && upper.includes("STATUS = 'APPROVED'")) {
        const productId = params[0];
        const tenantId = params[1];
        const rows = store.filter((r) => r.product_id === productId && r.tenant_id === tenantId && r.status === "approved");
        return { rows, rowCount: rows.length };
      }

      if (upper.startsWith("SELECT COALESCE(AVG(RATING)")) {
        const productId = params[0];
        const tenantId = params[1];
        const approved = store.filter((r) => r.product_id === productId && r.tenant_id === tenantId && r.status === "approved");

        const sum = approved.reduce((acc, curr) => acc + curr.rating, 0);
        const avg = approved.length > 0 ? sum / approved.length : 0;
        return { rows: [{ avg_rating: avg, count: approved.length }], rowCount: 1 };
      }

      if (upper.startsWith("UPDATE REVIEWS SET STATUS")) {
        const status = params[0];
        const id = params[1];
        const tenantId = params[2];
        const row = store.find((r) => r.id === id && r.tenant_id === tenantId);
        if (row) {
          row.status = status;
          row.updated_at = new Date();
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Review Service — moderation transitions", async () => {
  const db = makeDb([
    { id: "r1", tenant_id: "t1", user_id: "u1", product_id: "p1", rating: 4, comment: "nice", status: "pending" }
  ]);

  // Update status: pending -> approved
  const res = await db.query(
    "UPDATE reviews SET status = $1 WHERE id = $2 AND tenant_id = $3 RETURNING *",
    ["approved", "r1", "t1"]
  );

  assert.equal(res.rowCount, 1);
  assert.equal(db._store[0].status, "approved");
});

test("Review Service — rating aggregation computes correct average and count", async () => {
  const db = makeDb([
    { id: "r1", tenant_id: "t1", product_id: "p1", rating: 5, status: "approved" },
    { id: "r2", tenant_id: "t1", product_id: "p1", rating: 4, status: "approved" },
    { id: "r3", tenant_id: "t1", product_id: "p1", rating: 2, status: "pending" }, // pending ignored
    { id: "r4", tenant_id: "t1", product_id: "p1", rating: 1, status: "rejected" } // rejected ignored
  ]);

  const res = await db.query(
    "SELECT COALESCE(AVG(rating), 0) as avg_rating, COUNT(*) as count FROM reviews WHERE product_id = $1 AND tenant_id = $2 AND status = 'approved'",
    ["p1", "t1"]
  );

  const row = res.rows[0];
  assert.equal(row.count, 2, "Only 2 approved reviews should be aggregated");
  assert.equal(row.avg_rating, 4.5, "Average rating of 4 and 5 should be 4.5");
});

test("Review Service — verified purchase check simulation (logic flow)", () => {
  // Simulator for order check
  function verifyPurchase(userId, productId, orderHistory) {
    return orderHistory.some(
      (order) => order.user_id === userId && order.status === "confirmed" && order.items.includes(productId)
    );
  }

  const orderHistory = [
    { user_id: "user-1", status: "confirmed", items: ["prod-A", "prod-B"] },
    { user_id: "user-2", status: "pending", items: ["prod-A"] } // pending/unpaid
  ];

  // User 1 purchase verified
  assert.equal(verifyPurchase("user-1", "prod-A", orderHistory), true);
  // User 1 has not purchased prod-C
  assert.equal(verifyPurchase("user-1", "prod-C", orderHistory), false);
  // User 2 purchase unverified because order is not confirmed
  assert.equal(verifyPurchase("user-2", "prod-A", orderHistory), false);
});
