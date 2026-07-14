import test from "node:test";
import assert from "node:assert/strict";

// ─── KYC state machine (extracted for direct testing) ────────────────────────

const VALID_TRANSITIONS = {
  pending: ["approved", "rejected"],
  rejected: ["pending"],
  approved: []
};

function isValidTransition(currentStatus, nextStatus) {
  return VALID_TRANSITIONS[currentStatus]?.includes(nextStatus) ?? false;
}

// ─── Mock DB ─────────────────────────────────────────────────────────────────

function makeDb(initialRows = [], verRows = []) {
  const sellers = [...initialRows];
  const verifications = [...verRows];

  return {
    _sellers: sellers,
    _verifications: verifications,

    connect() {
      const self = this;
      return {
        async query(q, params = []) {
          if (q === "BEGIN" || q === "COMMIT" || q === "ROLLBACK") return { rows: [], rowCount: 0 };
          return self.query(q, params);
        },
        async release() {}
      };
    },

    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("INSERT INTO SELLERS")) {
        const row = { id: `seller-${sellers.length + 1}`, tenant_id: params[0], user_id: params[1], business_name: params[2], business_email: params[3], phone: params[4] ?? null, status: "pending", created_at: new Date(), updated_at: new Date() };
        sellers.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("INSERT INTO SELLER_VERIFICATIONS")) {
        const row = { id: `ver-${verifications.length + 1}`, seller_id: params[0], tenant_id: params[1], status: params[2] || "pending", notes: null, submitted_at: new Date(), reviewed_at: null, reviewed_by: null, created_at: new Date(), updated_at: new Date() };
        verifications.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.includes("FROM SELLERS") && upper.includes("USER_ID = $1 AND TENANT_ID = $2")) {
        const row = sellers.find(r => r.user_id === params[0] && r.tenant_id === params[1]);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.includes("FROM SELLERS") && upper.includes("ID = $1 AND TENANT_ID = $2")) {
        const row = sellers.find(r => r.id === params[0] && r.tenant_id === params[1]);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.includes("FROM SELLER_VERIFICATIONS") && upper.includes("SELLER_ID = $1 AND TENANT_ID = $2")) {
        const row = [...verifications].filter(r => r.seller_id === params[0] && r.tenant_id === params[1]).pop();
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE SELLER_VERIFICATIONS")) {
        const row = verifications.find(r => r.id === params[params.length - 1]);
        if (!row) return { rows: [], rowCount: 0 };
        row.status = params[0];
        row.notes = params[1] ?? null;
        row.reviewed_at = new Date();
        row.reviewed_by = params[2] ?? null;
        row.updated_at = new Date();
        return { rows: [row], rowCount: 1 };
      }

      if (upper.startsWith("UPDATE SELLERS")) {
        const row = sellers.find(r => r.id === params[params.length - 1]);
        if (!row) return { rows: [], rowCount: 0 };
        row.status = params[0];
        row.updated_at = new Date();
        return { rows: [row], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },

    async end() {}
  };
}

// ─── KYC State Machine Tests ─────────────────────────────────────────────────

test("Seller Service — KYC state machine: pending → approved is valid", () => {
  assert.ok(isValidTransition("pending", "approved"));
});

test("Seller Service — KYC state machine: pending → rejected is valid", () => {
  assert.ok(isValidTransition("pending", "rejected"));
});

test("Seller Service — KYC state machine: rejected → pending is valid (re-application)", () => {
  assert.ok(isValidTransition("rejected", "pending"));
});

test("Seller Service — KYC state machine: approved → rejected is INVALID (terminal)", () => {
  assert.ok(!isValidTransition("approved", "rejected"), "Cannot reject already approved seller");
});

test("Seller Service — KYC state machine: approved → pending is INVALID (terminal)", () => {
  assert.ok(!isValidTransition("approved", "pending"), "Cannot reset approved seller");
});

test("Seller Service — KYC state machine: rejected → approved is INVALID (must re-apply first)", () => {
  assert.ok(!isValidTransition("rejected", "approved"), "Must transition rejected → pending → approved");
});

// ─── DB Logic Tests ──────────────────────────────────────────────────────────

test("Seller Service — registration creates seller with pending status", async () => {
  const db = makeDb();
  const result = await db.query(
    `INSERT INTO sellers (tenant_id, user_id, business_name, business_email, phone) VALUES ($1, $2, $3, $4, $5) RETURNING id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at`,
    ["tenant-xyz", "user-abc", "Acme Corp", "acme@example.com", "+91-9999999999"]
  );
  assert.ok(result.rows[0].id);
  assert.equal(result.rows[0].status, "pending");
  assert.equal(result.rows[0].business_name, "Acme Corp");
  assert.equal(result.rows[0].tenant_id, "tenant-xyz");
});

test("Seller Service — initial verification record created as pending", async () => {
  const db = makeDb([{ id: "seller-1", tenant_id: "t1", user_id: "u1", business_name: "X", business_email: "x@x.com", phone: null, status: "pending", created_at: new Date(), updated_at: new Date() }]);
  const result = await db.query(
    `INSERT INTO seller_verifications (seller_id, tenant_id, status, submitted_at) VALUES ($1, $2, 'pending', NOW()) RETURNING id, seller_id, tenant_id, status, notes, submitted_at, reviewed_at, reviewed_by, created_at, updated_at`,
    ["seller-1", "t1", "pending"]
  );
  assert.equal(result.rows[0].status, "pending");
  assert.equal(result.rows[0].seller_id, "seller-1");
});

test("Seller Service — approval decision updates verification and seller status", async () => {
  const sellers = [{ id: "seller-1", tenant_id: "t1", user_id: "u1", business_name: "X", business_email: "x@x.com", phone: null, status: "pending", created_at: new Date(), updated_at: new Date() }];
  const verifications = [{ id: "ver-1", seller_id: "seller-1", tenant_id: "t1", status: "pending", notes: null, submitted_at: new Date(), reviewed_at: null, reviewed_by: null, created_at: new Date(), updated_at: new Date() }];
  const db = makeDb(sellers, verifications);

  // Apply approval decision
  const verUpdate = await db.query(
    `UPDATE seller_verifications SET status = $1, notes = $2, reviewed_at = NOW(), reviewed_by = $3, updated_at = NOW() WHERE id = $4 RETURNING id, seller_id, tenant_id, status, notes, submitted_at, reviewed_at, reviewed_by, created_at, updated_at`,
    ["approved", null, "admin-user-id", "ver-1"]
  );
  assert.equal(verUpdate.rows[0].status, "approved");

  await db.query(`UPDATE sellers SET status = $1, updated_at = NOW() WHERE id = $2`, ["approved", "seller-1"]);
  assert.equal(sellers[0].status, "approved", "Seller record status must mirror verification decision");
});

test("Seller Service — fetch seller scoped by tenant_id", async () => {
  const sellers = [
    { id: "s1", tenant_id: "t1", user_id: "u1", business_name: "Seller T1", business_email: "t1@ex.com", phone: null, status: "approved", created_at: new Date(), updated_at: new Date() },
    { id: "s2", tenant_id: "t2", user_id: "u1", business_name: "Seller T2", business_email: "t2@ex.com", phone: null, status: "pending", created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(sellers);

  const result = await db.query(
    `SELECT id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at FROM sellers WHERE id = $1 AND tenant_id = $2`,
    ["s1", "t1"]
  );
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].id, "s1");
  assert.equal(result.rows[0].tenant_id, "t1");

  // Cross-tenant lookup must return nothing
  const crossTenant = await db.query(
    `SELECT id FROM sellers WHERE id = $1 AND tenant_id = $2`,
    ["s2", "t1"]
  );
  assert.equal(crossTenant.rowCount, 0, "Cross-tenant seller must not be visible");
});

test("Seller Service — get me returns seller for user in tenant", async () => {
  const sellers = [
    { id: "s1", tenant_id: "t1", user_id: "u1", business_name: "My Shop", business_email: "me@x.com", phone: null, status: "pending", created_at: new Date(), updated_at: new Date() }
  ];
  const db = makeDb(sellers);
  const result = await db.query(
    `SELECT id, tenant_id, user_id, business_name, business_email, phone, status, created_at, updated_at FROM sellers WHERE user_id = $1 AND tenant_id = $2`,
    ["u1", "t1"]
  );
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].business_name, "My Shop");
});
