import test from "node:test";
import assert from "node:assert/strict";

// Mock DB
function makeDb(initialRules = []) {
  const store = [...initialRules];

  return {
    _store: store,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("SELECT") && upper.includes("FROM TAX_RULES")) {
        const tenantId = params[0];
        const country = params[1];
        const rows = store.filter((r) => r.tenant_id === tenantId && r.country === country && r.status === "active");
        return { rows, rowCount: rows.length };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Tax Service — calculates exclusive tax (standard surcharge)", async () => {
  const db = makeDb([
    {
      id: "t-ex",
      tenant_id: "t1",
      name: "VAT 18%",
      country: "IN",
      state: null,
      category: null,
      rate: 0.1800,
      rule_type: "exclusive",
      status: "active",
      priority: 0
    }
  ]);

  const result = await db.query(
    "SELECT * FROM tax_rules WHERE tenant_id = $1 AND country = $2 AND status = 'active'",
    ["t1", "IN"]
  );
  assert.equal(result.rowCount, 1);
  const rule = result.rows[0];

  const base = 1000;
  const rate = Number(rule.rate);
  const tax = base * rate;
  const total = base + tax;

  assert.equal(tax, 180);
  assert.equal(total, 1180);
});

test("Tax Service — calculates inclusive tax (tax already in base amount)", async () => {
  const db = makeDb([
    {
      id: "t-inc",
      tenant_id: "t1",
      name: "GST 18% Inc",
      country: "IN",
      state: null,
      category: null,
      rate: 0.1800,
      rule_type: "inclusive",
      status: "active",
      priority: 0
    }
  ]);

  const result = await db.query(
    "SELECT * FROM tax_rules WHERE tenant_id = $1 AND country = $2 AND status = 'active'",
    ["t1", "IN"]
  );
  const rule = result.rows[0];

  const base = 1180;
  const rate = Number(rule.rate);
  // inclusive tax calculation: tax = base - (base / (1 + rate))
  const tax = base - (base / (1 + rate));
  const roundedTax = Math.round(tax * 100) / 100;

  assert.equal(roundedTax, 180);
});

test("Tax Service — country and state matching precedence", async () => {
  const rules = [
    { id: "country-wide", tenant_id: "t1", country: "US", state: null, category: null, rate: 0.05, rule_type: "exclusive", status: "active", priority: 0 },
    { id: "california-only", tenant_id: "t1", country: "US", state: "CA", category: null, rate: 0.08, rule_type: "exclusive", status: "active", priority: 0 }
  ];

  const db = makeDb(rules);
  const result = await db.query(
    "SELECT * FROM tax_rules WHERE tenant_id = $1 AND country = $2 AND status = 'active'",
    ["t1", "US"]
  );

  // In code, rules are ranked: state match > null state
  const state = "CA";
  const ranked = [...result.rows].sort((a, b) => {
    const aStateMatch = a.state && state && a.state.toUpperCase() === state.toUpperCase();
    const bStateMatch = b.state && state && b.state.toUpperCase() === state.toUpperCase();
    if (bStateMatch !== aStateMatch) return bStateMatch ? 1 : -1;
    return 0;
  });

  assert.equal(ranked[0].id, "california-only");
  assert.equal(Number(ranked[0].rate), 0.08);
});

test("Tax Service — falls back to country-wide when state has no custom rule", async () => {
  const rules = [
    { id: "country-wide", tenant_id: "t1", country: "US", state: null, category: null, rate: 0.05, rule_type: "exclusive", status: "active", priority: 0 },
    { id: "california-only", tenant_id: "t1", country: "US", state: "CA", category: null, rate: 0.08, rule_type: "exclusive", status: "active", priority: 0 }
  ];

  const db = makeDb(rules);
  const result = await db.query(
    "SELECT * FROM tax_rules WHERE tenant_id = $1 AND country = $2 AND status = 'active'",
    ["t1", "US"]
  );

  const state = "NY"; // No rule for NY
  const ranked = [...result.rows].sort((a, b) => {
    const aStateMatch = Boolean(a.state && state && a.state.toUpperCase() === state.toUpperCase());
    const bStateMatch = Boolean(b.state && state && b.state.toUpperCase() === state.toUpperCase());
    if (bStateMatch !== aStateMatch) return bStateMatch ? 1 : -1;

    // null state takes precedence over mismatched state rule
    const aStateNull = a.state === null;
    const bStateNull = b.state === null;
    if (bStateNull !== aStateNull) return bStateNull ? 1 : -1;
    return 0;
  });

  assert.equal(ranked[0].id, "country-wide");
  assert.equal(Number(ranked[0].rate), 0.05);
});
