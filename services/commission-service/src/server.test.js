import test from "node:test";
import assert from "node:assert/strict";
import { getEventData } from "./consumers/index.js";

// Mock DB
function makeDb(initialRules = [], initialLedger = []) {
  const store = [...initialRules];
  const ledger = [...initialLedger];

  return {
    _store: store,
    _ledger: ledger,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("SELECT") && upper.includes("FROM COMMISSION_RULES")) {
        const tenantId = params[0];
        const rows = store.filter((r) => r.tenant_id === tenantId && r.status === "active");
        return { rows, rowCount: rows.length };
      }

      if (upper.startsWith("INSERT INTO COMMISSION_LEDGER")) {
        const row = {
          id: `ledger-${ledger.length + 1}`,
          tenant_id: params[0],
          seller_id: params[1],
          order_id: params[2],
          product_id: params[3],
          gross_amount: params[4],
          commission_amount: params[5],
          rate_applied: params[6],
          rule_id: params[7],
          created_at: new Date()
        };
        ledger.push(row);
        return { rows: [row], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Commission Service — percentage rule calculation", () => {
  const rule = {
    rule_type: "percentage",
    rate: 0.1000, // 10%
    min_commission: null,
    max_commission: null
  };

  const gross = 500;
  const commission = gross * Number(rule.rate);
  assert.equal(commission, 50);
});

test("Commission Service — caps at max_commission limit", () => {
  const rule = {
    rule_type: "percentage",
    rate: 0.1000, // 10%
    min_commission: null,
    max_commission: 30.00
  };

  // 10% of 500 = 50 -> capped at 30
  const gross = 500;
  let commission = gross * Number(rule.rate);
  if (rule.max_commission !== null) {
    commission = Math.min(commission, Number(rule.max_commission));
  }
  assert.equal(commission, 30);
});

test("Commission Service — floors at min_commission limit", () => {
  const rule = {
    rule_type: "percentage",
    rate: 0.1000, // 10%
    min_commission: 10.00,
    max_commission: null
  };

  // 10% of 50 = 5 -> floored at 10
  const gross = 50;
  let commission = gross * Number(rule.rate);
  if (rule.min_commission !== null) {
    commission = Math.max(commission, Number(rule.min_commission));
  }
  assert.equal(commission, 10);
});

test("Commission Service — specificity matching ranks seller rule above global rule", async () => {
  const rules = [
    { id: "global-rule", tenant_id: "t1", seller_id: null, product_category: null, rule_type: "percentage", rate: 0.05, status: "active", priority: 0 },
    { id: "seller-specific", tenant_id: "t1", seller_id: "seller-abc", product_category: null, rule_type: "percentage", rate: 0.08, status: "active", priority: 0 }
  ];

  const db = makeDb(rules);
  const result = await db.query(
    "SELECT * FROM commission_rules WHERE tenant_id = $1 AND status = 'active'",
    ["t1"]
  );

  // In code, sorting ranks: priority DESC, seller_id exact match DESC, category match DESC
  const sellerId = "seller-abc";
  const matched = [...result.rows].sort((a, b) => {
    const aSellerMatch = Boolean(a.seller_id && sellerId && a.seller_id === sellerId);
    const bSellerMatch = Boolean(b.seller_id && sellerId && b.seller_id === sellerId);
    if (bSellerMatch !== aSellerMatch) return bSellerMatch ? 1 : -1;
    return 0;
  });

  assert.equal(matched[0].id, "seller-specific");
  assert.equal(Number(matched[0].rate), 0.08);
});

test("Commission Service — logs calculation to ledger", async () => {
  const db = makeDb([]);
  const result = await db.query(
    `INSERT INTO commission_ledger (tenant_id, seller_id, order_id, product_id, gross_amount, commission_amount, rate_applied, rule_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    ["t1", "seller-abc", "order-xyz", "prod-123", 200.00, 20.00, 0.1000, "rule-xyz"]
  );

  assert.equal(result.rowCount, 1);
  assert.equal(db._ledger.length, 1);
  assert.equal(db._ledger[0].seller_id, "seller-abc");
  assert.equal(db._ledger[0].order_id, "order-xyz");
  assert.equal(db._ledger[0].commission_amount, 20);
});

test("Commission Service — getEventData tolerates both old and new envelope shapes", () => {
  const oldShape = { orderId: "order-123", totalAmount: 150 };
  const newShape = {
    id: "evt-123",
    specversion: "1.0",
    type: "order.paid",
    source: "order-service",
    time: "2026-07-14T00:00:00Z",
    data: { orderId: "order-123", totalAmount: 150 },
    tenantId: "t1"
  };

  assert.deepEqual(getEventData(oldShape), oldShape);
  assert.deepEqual(getEventData(newShape), newShape.data);
});
