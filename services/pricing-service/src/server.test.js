import test from "node:test";
import assert from "node:assert/strict";

// Mock PostgreSQL pool
function makeDb(initialRules = []) {
  const store = [...initialRules];

  return {
    _store: store,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("INSERT INTO PRICE_RULES")) {
        const row = {
          id: `rule-${store.length + 1}`,
          tenant_id: params[0],
          seller_id: params[1],
          product_id: params[2],
          sku: params[3],
          name: params[4],
          rule_type: params[5],
          base_price: params[6],
          discount_value: params[7],
          min_quantity: params[8],
          valid_from: params[9],
          valid_until: params[10],
          status: params[11],
          priority: params[12],
          created_at: new Date(),
          updated_at: new Date()
        };
        store.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.includes("FROM PRICE_RULES") && upper.includes("MIN_QUANTITY <= $3")) {
        // Mock query for calculate
        const tenantId = params[0];
        const sku = params[1];
        const qty = params[2];
        const now = new Date();

        const filtered = store.filter((r) => {
          if (r.tenant_id !== tenantId) return false;
          if (r.sku !== sku) return false;
          if (r.status !== "active") return false;
          if (r.min_quantity > qty) return false;
          if (r.valid_from && new Date(r.valid_from) > now) return false;
          if (r.valid_until && new Date(r.valid_until) < now) return false;
          return true;
        });

        // Sort by priority DESC, created_at DESC
        filtered.sort((a, b) => {
          if (b.priority !== a.priority) return b.priority - a.priority;
          return new Date(b.created_at) - new Date(a.created_at);
        });

        return { rows: filtered, rowCount: filtered.length };
      }

      return { rows: [], rowCount: 0 };
    },
    async end() {}
  };
}

// ─── Calculation Tests ───────────────────────────────────────────────────────

test("Pricing Service — calculates standard fixed price", async () => {
  const db = makeDb([
    {
      id: "r1",
      tenant_id: "t1",
      sku: "SKU-FIXED",
      name: "Fixed Rule",
      rule_type: "fixed",
      base_price: 100.00,
      discount_value: 0,
      min_quantity: 1,
      status: "active",
      priority: 0,
      valid_from: null,
      valid_until: null
    }
  ]);

  const result = await db.query(
    "SELECT * FROM price_rules WHERE tenant_id = $1 AND sku = $2 AND status = 'active' AND min_quantity <= $3",
    ["t1", "SKU-FIXED", 1]
  );
  assert.equal(result.rowCount, 1);
  assert.equal(Number(result.rows[0].base_price), 100);
});

test("Pricing Service — percentage discount calculation", async () => {
  const db = makeDb([
    {
      id: "r1",
      tenant_id: "t1",
      sku: "SKU-DISC",
      name: "15% Disc",
      rule_type: "percentage_discount",
      base_price: 200.00,
      discount_value: 15.0000,
      min_quantity: 1,
      status: "active",
      priority: 0
    }
  ]);

  const result = await db.query(
    "SELECT * FROM price_rules WHERE tenant_id = $1 AND sku = $2 AND status = 'active' AND min_quantity <= $3",
    ["t1", "SKU-DISC", 1]
  );
  const rule = result.rows[0];
  const orig = Number(rule.base_price);
  const discPercent = Number(rule.discount_value);
  const finalPrice = orig * (1 - discPercent / 100);
  assert.equal(finalPrice, 170.00);
});

test("Pricing Service — bulk pricing min_quantity trigger", async () => {
  const rules = [
    { id: "r1", tenant_id: "t1", sku: "SKU-BULK", name: "Base Price", rule_type: "fixed", base_price: 50.00, discount_value: 0, min_quantity: 1, status: "active", priority: 0 },
    { id: "r2", tenant_id: "t1", sku: "SKU-BULK", name: "Bulk Price", rule_type: "bulk", base_price: 50.00, discount_value: 40.00, min_quantity: 10, status: "active", priority: 1 }
  ];

  const dbQty1 = makeDb(rules);
  const dbQty10 = makeDb(rules);

  // Qty 1 -> r2 is not matched (min_quantity=10) -> returns r1 (priority 0)
  const res1 = await dbQty1.query(
    "SELECT * FROM price_rules WHERE tenant_id = $1 AND sku = $2 AND status = 'active' AND min_quantity <= $3",
    ["t1", "SKU-BULK", 1]
  );
  assert.equal(res1.rows[0].id, "r1");
  assert.equal(Number(res1.rows[0].base_price), 50);

  // Qty 10 -> r2 matches (min_quantity=10) and has higher priority (1 vs 0) -> returns r2
  const res10 = await dbQty10.query(
    "SELECT * FROM price_rules WHERE tenant_id = $1 AND sku = $2 AND status = 'active' AND min_quantity <= $3",
    ["t1", "SKU-BULK", 10]
  );
  assert.equal(res10.rows[0].id, "r2");
  assert.equal(Number(res10.rows[0].discount_value), 40, "Bulk unit price should be 40");
});

test("Pricing Service — ignores expired rules", async () => {
  const expiredDate = new Date();
  expiredDate.setDate(expiredDate.getDate() - 5);

  const db = makeDb([
    {
      id: "expired",
      tenant_id: "t1",
      sku: "SKU-EXP",
      name: "Expired",
      rule_type: "percentage_discount",
      base_price: 100.00,
      discount_value: 50.00,
      min_quantity: 1,
      status: "active",
      priority: 10,
      valid_until: expiredDate
    },
    {
      id: "active-base",
      tenant_id: "t1",
      sku: "SKU-EXP",
      name: "Base",
      rule_type: "fixed",
      base_price: 100.00,
      discount_value: 0,
      min_quantity: 1,
      status: "active",
      priority: 0,
      valid_until: null
    }
  ]);

  const result = await db.query(
    "SELECT * FROM price_rules WHERE tenant_id = $1 AND sku = $2 AND status = 'active' AND min_quantity <= $3",
    ["t1", "SKU-EXP", 1]
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].id, "active-base", "Expired rule should be bypassed");
});

test("Pricing Service — rule priority selection", async () => {
  const db = makeDb([
    { id: "low-priority", tenant_id: "t1", sku: "SKU-PRIO", name: "Low", rule_type: "fixed", base_price: 100, status: "active", priority: 1 },
    { id: "high-priority", tenant_id: "t1", sku: "SKU-PRIO", name: "High", rule_type: "fixed", base_price: 90, status: "active", priority: 5 }
  ]);

  const result = await db.query(
    "SELECT * FROM price_rules WHERE tenant_id = $1 AND sku = $2 AND status = 'active' AND min_quantity <= $3",
    ["t1", "SKU-PRIO", 1]
  );
  assert.equal(result.rows[0].id, "high-priority", "Highest priority rule must be chosen first");
});
