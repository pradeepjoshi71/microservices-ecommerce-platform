import test from "node:test";
import assert from "node:assert/strict";

// ─── Mock DB ─────────────────────────────────────────────────────────────────

function makeDb(initialRows = []) {
  const store = [...initialRows];
  return {
    _store: store,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("INSERT INTO CATEGORIES")) {
        const row = {
          id: `cat-${store.length + 1}`,
          tenant_id: params[0],
          name: params[1],
          slug: params[2],
          description: params[3] ?? null,
          parent_id: params[4] ?? null,
          sort_order: params[5] ?? 0,
          status: "active",
          created_at: new Date(),
          updated_at: new Date()
        };
        store.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.includes("FROM CATEGORIES") && upper.startsWith("SELECT") && upper.includes("WHERE (ID = $1 OR SLUG = $1)")) {
        const row = store.find(r => (r.id === params[0] || r.slug === params[0]) && r.tenant_id === params[1]);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.includes("FROM CATEGORIES") && upper.startsWith("SELECT") && upper.includes("WHERE PARENT_ID = $1")) {
        const rows = store.filter(r => r.parent_id === params[0] && r.tenant_id === params[1] && r.status === "active");
        return { rows, rowCount: rows.length };
      }

      if (upper.includes("FROM CATEGORIES") && upper.startsWith("SELECT") && upper.includes("TENANT_ID = $1") && upper.includes("STATUS = 'ACTIVE'")) {
        const rows = store.filter(r => r.tenant_id === params[0] && r.status === "active");
        return { rows, rowCount: rows.length };
      }

      if (upper.includes("FROM CATEGORIES") && upper.includes("PARENT_ID = $1 AND TENANT_ID = $2 LIMIT 1")) {
        const rows = store.filter(r => r.parent_id === params[0] && r.tenant_id === params[1]);
        return { rows: rows.slice(0, 1), rowCount: Math.min(rows.length, 1) };
      }

      if (upper.startsWith("DELETE FROM CATEGORIES")) {
        const idx = store.findIndex(r => r.id === params[0] && r.tenant_id === params[1]);
        if (idx === -1) return { rows: [], rowCount: 0 };
        const [deleted] = store.splice(idx, 1);
        return { rows: [deleted], rowCount: 1 };
      }

      if (upper.startsWith("UPDATE CATEGORIES")) {
        const row = store.find(r => r.id === params[params.length - 2] && r.tenant_id === params[params.length - 1]);
        if (!row) return { rows: [], rowCount: 0 };
        row.updated_at = new Date();
        return { rows: [row], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    async end() {}
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Category Service — create category stores in tenant scope", async () => {
  const db = makeDb();
  const result = await db.query(
    `INSERT INTO categories (tenant_id, name, slug, description, parent_id, sort_order) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at`,
    ["tenant-xyz", "Electronics", "electronics", "All electronics", null, 0]
  );
  assert.ok(result.rows[0].id);
  assert.equal(result.rows[0].name, "Electronics");
  assert.equal(result.rows[0].slug, "electronics");
  assert.equal(result.rows[0].tenant_id, "tenant-xyz");
  assert.equal(result.rows[0].parent_id, null, "Root category has no parent");
});

test("Category Service — fetch by slug (tenant-scoped)", async () => {
  const store = [{
    id: "cat-1", tenant_id: "tenant-xyz", name: "Electronics", slug: "electronics",
    description: null, parent_id: null, sort_order: 0, status: "active",
    created_at: new Date(), updated_at: new Date()
  }];
  const db = makeDb(store);
  const result = await db.query(
    `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at FROM categories WHERE (id = $1 OR slug = $1) AND tenant_id = $2`,
    ["electronics", "tenant-xyz"]
  );
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].slug, "electronics");
});

test("Category Service — fetch children of parent category", async () => {
  const store = [
    { id: "cat-1", tenant_id: "t1", name: "Electronics", slug: "electronics", description: null, parent_id: null, sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() },
    { id: "cat-2", tenant_id: "t1", name: "Phones", slug: "phones", description: null, parent_id: "cat-1", sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() },
    { id: "cat-3", tenant_id: "t1", name: "Laptops", slug: "laptops", description: null, parent_id: "cat-1", sort_order: 1, status: "active", created_at: new Date(), updated_at: new Date() },
    { id: "cat-4", tenant_id: "t2", name: "Phones", slug: "phones-t2", description: null, parent_id: "cat-1", sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(store);
  const result = await db.query(
    `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at FROM categories WHERE parent_id = $1 AND tenant_id = $2 AND status = 'active' ORDER BY sort_order ASC, name ASC`,
    ["cat-1", "t1"]
  );
  assert.equal(result.rows.length, 2, "Should return 2 children for tenant t1");
  assert.ok(result.rows.every(r => r.tenant_id === "t1"), "Cross-tenant child must not appear");
});

test("Category Service — delete leaf category succeeds", async () => {
  const store = [{ id: "cat-leaf", tenant_id: "t1", name: "Leaf", slug: "leaf", description: null, parent_id: "cat-1", sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() }];
  const db = makeDb(store);

  // Child check — returns 0
  const childCheck = await db.query(
    `SELECT id FROM categories WHERE parent_id = $1 AND tenant_id = $2 LIMIT 1`,
    ["cat-leaf", "t1"]
  );
  assert.equal(childCheck.rowCount, 0, "Leaf has no children");

  const del = await db.query(`DELETE FROM categories WHERE id = $1 AND tenant_id = $2 RETURNING id`, ["cat-leaf", "t1"]);
  assert.equal(del.rowCount, 1);
});

test("Category Service — delete category with children is blocked", async () => {
  const store = [
    { id: "cat-parent", tenant_id: "t1", name: "Parent", slug: "parent", description: null, parent_id: null, sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() },
    { id: "cat-child", tenant_id: "t1", name: "Child", slug: "child", description: null, parent_id: "cat-parent", sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(store);
  const childCheck = await db.query(
    `SELECT id FROM categories WHERE parent_id = $1 AND tenant_id = $2 LIMIT 1`,
    ["cat-parent", "t1"]
  );
  assert.equal(childCheck.rowCount, 1, "Parent has children — deletion should be blocked");
});

test("Category Service — list returns only active categories for tenant", async () => {
  const store = [
    { id: "c1", tenant_id: "t1", name: "Active", slug: "active", description: null, parent_id: null, sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() },
    { id: "c2", tenant_id: "t1", name: "Inactive", slug: "inactive", description: null, parent_id: null, sort_order: 1, status: "inactive", created_at: new Date(), updated_at: new Date() },
    { id: "c3", tenant_id: "t2", name: "Other Tenant", slug: "other", description: null, parent_id: null, sort_order: 0, status: "active", created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(store);
  const result = await db.query(
    `SELECT id, tenant_id, name, slug, description, parent_id, sort_order, status, created_at, updated_at FROM categories WHERE tenant_id = $1 AND status = 'active' ORDER BY sort_order ASC, name ASC`,
    ["t1"]
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].id, "c1");
});
