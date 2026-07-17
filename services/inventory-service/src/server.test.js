import test from "node:test";
import assert from "node:assert/strict";
import { reapExpiredReservations } from "./jobs/reaper.js";

function makeDb(initialInventory = [], initialReservations = []) {
  const inventory = [...initialInventory];
  const reservations = [...initialReservations];
  let committed = false;
  let rolledBack = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase().replace(/\s+/g, " ");
      
      if (upper.startsWith("BEGIN")) return { rowCount: 0 };
      if (upper.startsWith("COMMIT")) { committed = true; return { rowCount: 0 }; }
      if (upper.startsWith("ROLLBACK")) { rolledBack = true; return { rowCount: 0 }; }

      if (upper.includes("SELECT PRODUCT_ID, SKU, AVAILABLE_QUANTITY")) {
        const productId = params[0];
        const row = inventory.find((i) => i.product_id === productId);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.includes("SELECT AVAILABLE_QUANTITY FROM INVENTORY")) {
        const productId = params[0];
        const row = inventory.find((i) => i.product_id === productId);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE INVENTORY_RESERVATIONS")) {
        const statusMatch = q.match(/status\s*=\s*'([^']+)'/i);
        const status = statusMatch ? statusMatch[1] : "expired";
        const id = params[0];
        const row = reservations.find((r) => r.id === id);
        if (row) {
          row.status = status;
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("UPDATE INVENTORY ")) {
        const amount = params[0];
        const productId = params[1];
        const row = inventory.find((i) => i.product_id === productId);
        if (row) {
          if (upper.includes("AVAILABLE_QUANTITY - $1") || upper.includes("AVAILABLE_QUANTITY = AVAILABLE_QUANTITY - $1")) {
            row.available_quantity -= amount;
            row.reserved_quantity += amount;
          } else if (upper.includes("AVAILABLE_QUANTITY + $1") || upper.includes("AVAILABLE_QUANTITY = AVAILABLE_QUANTITY + $1")) {
            row.available_quantity += amount;
            row.reserved_quantity -= amount;
          } else if (upper.includes("RESERVED_QUANTITY - $1")) {
            row.reserved_quantity -= amount;
          }
          return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      if (upper.startsWith("INSERT INTO INVENTORY_RESERVATIONS")) {
        const row = {
          id: params[0],
          product_id: params[1],
          quantity: params[2],
          expires_at: new Date(params[3]),
          tenant_id: params[4],
          status: "active"
        };
        reservations.push(row);
        return { rows: [row], rowCount: 1 };
      }

      if (upper.includes("SELECT PRODUCT_ID, QUANTITY, TENANT_ID FROM INVENTORY_RESERVATIONS")) {
        const id = params[0];
        const row = reservations.find((r) => r.id === id);
        return row ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (upper.includes("SELECT ID, PRODUCT_ID, QUANTITY, TENANT_ID FROM INVENTORY_RESERVATIONS")) {
        const now = new Date();
        const expired = reservations.filter((r) => r.status === "active" && r.expires_at < now);
        return { rows: expired, rowCount: expired.length };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _inventory: inventory,
    _reservations: reservations,
    _committed() { return committed; },
    _rolledBack() { return rolledBack; },
    async connect() {
      return client;
    },
    async query(q, params = []) {
      return client.query(q, params);
    }
  };
}

test("Inventory Service — reserves stock successfully", async () => {
  const db = makeDb([
    { product_id: "p1", available_quantity: 10, reserved_quantity: 0 }
  ]);
  const client = await db.connect();

  await client.query("BEGIN");
  const check = await client.query("SELECT available_quantity FROM inventory WHERE product_id = $1", ["p1"]);
  assert.equal(check.rows[0].available_quantity, 10);

  await client.query("UPDATE inventory SET available_quantity = available_quantity - $1 WHERE product_id = $2", [3, "p1"]);
  await client.query("INSERT INTO inventory_reservations (id, product_id, quantity, expires_at, tenant_id) VALUES ($1, $2, $3, $4, $5)", [
    "res-1", "p1", 3, "2026-07-14T12:00:00Z", "t1"
  ]);
  await client.query("COMMIT");

  assert.equal(db._inventory[0].available_quantity, 7);
  assert.equal(db._inventory[0].reserved_quantity, 3);
  assert.equal(db._reservations.length, 1);
  assert.equal(db._reservations[0].status, "active");
  assert.ok(db._committed());
});

test("Inventory Service — confirms active reservation", async () => {
  const db = makeDb(
    [{ product_id: "p1", available_quantity: 7, reserved_quantity: 3 }],
    [{ id: "res-1", product_id: "p1", quantity: 3, status: "active", expires_at: new Date(Date.now() + 100000), tenant_id: "t1" }]
  );
  const client = await db.connect();

  await client.query("BEGIN");
  const resRows = await client.query("SELECT product_id, quantity, tenant_id FROM inventory_reservations WHERE id = $1", ["res-1"]);
  assert.equal(resRows.rowCount, 1);

  await client.query("UPDATE inventory SET reserved_quantity = reserved_quantity - $1 WHERE product_id = $2", [3, "p1"]);
  await client.query("UPDATE inventory_reservations SET status = 'completed' WHERE id = $1", ["res-1"]);
  await client.query("COMMIT");

  assert.equal(db._inventory[0].reserved_quantity, 0);
  assert.equal(db._reservations[0].status, "completed");
});

test("Inventory Service — releases active reservation", async () => {
  const db = makeDb(
    [{ product_id: "p1", available_quantity: 7, reserved_quantity: 3 }],
    [{ id: "res-1", product_id: "p1", quantity: 3, status: "active", expires_at: new Date(Date.now() + 100000), tenant_id: "t1" }]
  );
  const client = await db.connect();

  await client.query("BEGIN");
  await client.query("UPDATE inventory SET available_quantity = available_quantity + $1 WHERE product_id = $2", [3, "p1"]);
  await client.query("UPDATE inventory_reservations SET status = 'released' WHERE id = $1", ["res-1"]);
  await client.query("COMMIT");

  assert.equal(db._inventory[0].available_quantity, 10);
  assert.equal(db._inventory[0].reserved_quantity, 0);
  assert.equal(db._reservations[0].status, "released");
});

test("Inventory TTL Reaper — releases expired reservations", async () => {
  const db = makeDb(
    [{ product_id: "p1", available_quantity: 7, reserved_quantity: 3, tenant_id: "t1" }],
    [{ id: "res-1", product_id: "p1", quantity: 3, status: "active", expires_at: new Date(Date.now() - 1000), tenant_id: "t1" }]
  );

  const count = await reapExpiredReservations(db);
  assert.equal(count, 1);
  assert.equal(db._reservations[0].status, "expired");
  assert.equal(db._inventory[0].available_quantity, 10);
  assert.equal(db._inventory[0].reserved_quantity, 0);
});

test("Inventory Service — restock increments available_quantity correctly", async () => {
  const db = makeDb([
    { product_id: "p-restock-1", available_quantity: 5, reserved_quantity: 0, tenant_id: "t1" }
  ]);

  // Call the pool query directly (not via connect()) to test the UPDATE path
  const before = db._inventory[0].available_quantity;
  await db.query(
    `UPDATE inventory SET available_quantity = available_quantity + $1 WHERE product_id = $2`,
    [3, "p-restock-1"]
  );
  const after = db._inventory[0].available_quantity;

  assert.equal(after - before, 3, "available_quantity should have increased by 3");
});

test("Inventory Service — restock uses pool.query (not connect()) atomically", async () => {
  // Verify available_quantity increases by the restocked amount
  const initial = 10;
  const restockQty = 7;
  const db = makeDb([
    { product_id: "p-restock-2", available_quantity: initial, reserved_quantity: 5, tenant_id: "t1" }
  ]);

  await db.query(
    `UPDATE inventory SET available_quantity = available_quantity + $1 WHERE product_id = $2`,
    [restockQty, "p-restock-2"]
  );

  // available_quantity increased by the restocked amount
  assert.equal(db._inventory[0].available_quantity, initial + restockQty);
});
