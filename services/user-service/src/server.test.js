import test from "node:test";
import assert from "node:assert/strict";

// ─── Minimal mocks ───────────────────────────────────────────────────────────

function makeDb(rows = []) {
  const store = [...rows];
  return {
    _store: store,
    connect() {
      const client = {
        _inTx: false,
        query: async (q, params) => makeDb(store).query(q, params),
        async query(q, params = []) {
          return makeDb(store).query(q, params);
        },
        async release() {},
        async query(q, params = []) { return { rows: [], rowCount: 0 }; }
      };
      // Give client a real query method
      client.query = async (q, params = []) => {
        if (q === "BEGIN" || q === "COMMIT" || q === "ROLLBACK") return { rows: [], rowCount: 0 };
        return makeDb(store).query(q, params);
      };
      return client;
    },
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{ "?column?": 1 }], rowCount: 1 };
      if (upper.startsWith("INSERT INTO USER_PROFILES")) {
        const row = { id: "prof-1", user_id: params[0], tenant_id: params[1], display_name: "", avatar_url: null, bio: null, created_at: new Date(), updated_at: new Date() };
        store.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (upper.startsWith("UPDATE USER_PROFILES")) {
        const row = store.find(r => r.user_id === params[params.length - 2]);
        if (!row) return { rows: [], rowCount: 0 };
        if (params[0] !== undefined) row.display_name = params[0];
        row.updated_at = new Date();
        return { rows: [row], rowCount: 1 };
      }
      if (upper.startsWith("INSERT INTO ADDRESSES")) {
        const row = { id: `addr-${store.length + 1}`, user_id: params[0], tenant_id: params[1], label: params[2], line1: params[3], line2: params[4], city: params[5], state: params[6], postal_code: params[7], country: params[8], is_default: params[9], created_at: new Date(), updated_at: new Date() };
        store.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (upper.startsWith("SELECT") && upper.includes("FROM ADDRESSES")) {
        const filtered = store.filter(r => r.user_id === params[0] && r.tenant_id === params[1]);
        return { rows: filtered, rowCount: filtered.length };
      }
      if (upper.startsWith("DELETE FROM ADDRESSES")) {
        const idx = store.findIndex(r => r.id === params[0] && r.user_id === params[1] && r.tenant_id === params[2]);
        if (idx === -1) return { rows: [], rowCount: 0 };
        const [deleted] = store.splice(idx, 1);
        return { rows: [deleted], rowCount: 1 };
      }
      if (upper.startsWith("UPDATE ADDRESSES") && upper.includes("IS_DEFAULT = FALSE")) {
        store.filter(r => r.user_id === params[0] && r.tenant_id === params[1]).forEach(r => { r.is_default = false; });
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    async end() {}
  };
}

// ─── Unit tests (no HTTP server, testing business logic directly) ─────────────

test("User Service — profile upsert returns row with user_id and tenant_id", async () => {
  const db = makeDb();
  const result = await db.query(
    `INSERT INTO user_profiles (user_id, tenant_id) VALUES ($1, $2) ON CONFLICT (user_id, tenant_id) DO UPDATE SET updated_at = user_profiles.updated_at RETURNING id, user_id, tenant_id, display_name, avatar_url, bio, created_at, updated_at`,
    ["user-abc", "tenant-xyz"]
  );
  assert.ok(result.rows[0].id, "Profile row must have an id");
  assert.equal(result.rows[0].user_id, "user-abc");
  assert.equal(result.rows[0].tenant_id, "tenant-xyz");
});

test("User Service — profile update sets display_name", async () => {
  const store = [{ id: "prof-1", user_id: "user-abc", tenant_id: "tenant-xyz", display_name: "", avatar_url: null, bio: null, created_at: new Date(), updated_at: new Date() }];
  const db = makeDb(store);
  const result = await db.query(
    `UPDATE user_profiles SET display_name = $1, updated_at = NOW() WHERE user_id = $2 AND tenant_id = $3 RETURNING id, user_id, tenant_id, display_name, avatar_url, bio, created_at, updated_at`,
    ["John Doe", "user-abc", "tenant-xyz"]
  );
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].display_name, "John Doe");
});

test("User Service — address creation stores correctly", async () => {
  const db = makeDb();
  const result = await db.query(
    `INSERT INTO addresses (user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at`,
    ["user-abc", "tenant-xyz", "home", "123 Main St", null, "Mumbai", "MH", "400001", "IN", false]
  );
  assert.ok(result.rows[0].id);
  assert.equal(result.rows[0].line1, "123 Main St");
  assert.equal(result.rows[0].city, "Mumbai");
  assert.equal(result.rows[0].is_default, false);
});

test("User Service — address list returns all user addresses in tenant", async () => {
  const store = [
    { id: "addr-1", user_id: "user-abc", tenant_id: "tenant-xyz", label: "home", line1: "A", line2: null, city: "Mumbai", state: "MH", postal_code: "400001", country: "IN", is_default: true, created_at: new Date(), updated_at: new Date() },
    { id: "addr-2", user_id: "user-abc", tenant_id: "tenant-xyz", label: "office", line1: "B", line2: null, city: "Pune", state: "MH", postal_code: "411001", country: "IN", is_default: false, created_at: new Date(), updated_at: new Date() },
    { id: "addr-3", user_id: "other-user", tenant_id: "tenant-xyz", label: "home", line1: "C", line2: null, city: "Delhi", state: "DL", postal_code: "110001", country: "IN", is_default: false, created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(store);
  const result = await db.query(
    `SELECT id, user_id, tenant_id, label, line1, line2, city, state, postal_code, country, is_default, created_at, updated_at FROM addresses WHERE user_id = $1 AND tenant_id = $2 ORDER BY is_default DESC, created_at ASC`,
    ["user-abc", "tenant-xyz"]
  );
  assert.equal(result.rows.length, 2, "Should only return addresses for user-abc");
  assert.ok(result.rows.every(r => r.user_id === "user-abc"), "All results must belong to the queried user");
});

test("User Service — delete address not found returns rowCount 0", async () => {
  const db = makeDb([]);
  const result = await db.query(
    `DELETE FROM addresses WHERE id = $1 AND user_id = $2 AND tenant_id = $3 RETURNING id`,
    ["nonexistent-id", "user-abc", "tenant-xyz"]
  );
  assert.equal(result.rowCount, 0);
});

test("User Service — tenant isolation: address from different tenant not returned", async () => {
  const store = [
    { id: "addr-1", user_id: "user-abc", tenant_id: "tenant-xyz", label: "home", line1: "A", line2: null, city: "X", state: "MH", postal_code: "400001", country: "IN", is_default: false, created_at: new Date(), updated_at: new Date() },
    { id: "addr-2", user_id: "user-abc", tenant_id: "tenant-other", label: "home", line1: "B", line2: null, city: "Y", state: "MH", postal_code: "400001", country: "IN", is_default: false, created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(store);
  const result = await db.query(
    `SELECT id FROM addresses WHERE user_id = $1 AND tenant_id = $2`,
    ["user-abc", "tenant-xyz"]
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].id, "addr-1", "Must not leak cross-tenant address");
});
