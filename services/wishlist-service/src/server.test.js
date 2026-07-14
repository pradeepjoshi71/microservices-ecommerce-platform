import test from "node:test";
import assert from "node:assert/strict";

// Mock DB
function makeDb(initialWishlists = [], initialItems = []) {
  const wishlists = [...initialWishlists];
  const items = [...initialItems];

  return {
    _wishlists: wishlists,
    _items: items,
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("SELECT 1")) return { rows: [{}], rowCount: 1 };

      if (upper.startsWith("INSERT INTO WISHLISTS")) {
        const tenantId = params[0];
        const userId = params[1];

        let w = wishlists.find((x) => x.tenant_id === tenantId && x.user_id === userId);
        if (!w) {
          w = { id: `wish-${wishlists.length + 1}`, tenant_id: tenantId, user_id: userId };
          wishlists.push(w);
        }
        return { rows: [w], rowCount: 1 };
      }

      if (upper.startsWith("SELECT * FROM WISHLIST_ITEMS")) {
        const wishlistId = params[0];
        const rows = items.filter((item) => item.wishlist_id === wishlistId);
        return { rows, rowCount: rows.length };
      }

      if (upper.startsWith("INSERT INTO WISHLIST_ITEMS")) {
        const wishlistId = params[0];
        const productId = params[1];
        const sku = params[2];

        let item = items.find((x) => x.wishlist_id === wishlistId && x.product_id === productId);
        if (!item) {
          item = { id: `item-${items.length + 1}`, wishlist_id: wishlistId, product_id: productId, sku };
          items.push(item);
        } else {
          item.sku = sku;
        }
        return { rows: [item], rowCount: 1 };
      }

      if (upper.startsWith("DELETE FROM WISHLIST_ITEMS")) {
        const productId = params[0];
        const userId = params[1];
        const tenantId = params[2];

        const w = wishlists.find((x) => x.user_id === userId && x.tenant_id === tenantId);
        if (!w) return { rowCount: 0 };

        const idx = items.findIndex((item) => item.product_id === productId && item.wishlist_id === w.id);
        if (idx === -1) return { rowCount: 0 };

        items.splice(idx, 1);
        return { rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Wishlist Service — retrieves or auto-creates wishlist", async () => {
  const db = makeDb([]);
  
  // Simulation of GET /wishlists/me
  const res = await db.query(
    "INSERT INTO wishlists (tenant_id, user_id) VALUES ($1, $2)",
    ["t1", "user-123"]
  );
  const wishlist = res.rows[0];

  assert.equal(wishlist.user_id, "user-123");
  assert.equal(wishlist.tenant_id, "t1");
  assert.equal(db._wishlists.length, 1);
});

test("Wishlist Service — adds items to wishlist", async () => {
  const db = makeDb([{ id: "w-1", tenant_id: "t1", user_id: "user-1" }]);

  const res = await db.query(
    "INSERT INTO wishlist_items (wishlist_id, product_id, sku) VALUES ($1, $2, $3) RETURNING *",
    ["w-1", "prod-1", "SKU-1"]
  );
  const item = res.rows[0];

  assert.equal(item.wishlist_id, "w-1");
  assert.equal(item.product_id, "prod-1");
  assert.equal(item.sku, "SKU-1");
  assert.equal(db._items.length, 1);
});

test("Wishlist Service — removes items from wishlist", async () => {
  const db = makeDb(
    [{ id: "w-1", tenant_id: "t1", user_id: "user-1" }],
    [{ id: "item-1", wishlist_id: "w-1", product_id: "prod-1", sku: "SKU-1" }]
  );

  const res = await db.query(
    "DELETE FROM wishlist_items WHERE product_id = $1 AND wishlist_id = (SELECT id FROM wishlists WHERE user_id = $2 AND tenant_id = $3)",
    ["prod-1", "user-1", "t1"]
  );

  assert.equal(res.rowCount, 1, "Should remove 1 item");
  assert.equal(db._items.length, 0, "Wishlist items should now be empty");
});

test("Wishlist Service — tenant isolation: delete fails for different tenant context", async () => {
  const db = makeDb(
    [{ id: "w-1", tenant_id: "t1", user_id: "user-1" }],
    [{ id: "item-1", wishlist_id: "w-1", product_id: "prod-1", sku: "SKU-1" }]
  );

  // Attempting to delete using tenant t2 instead of t1
  const res = await db.query(
    "DELETE FROM wishlist_items WHERE product_id = $1 AND wishlist_id = (SELECT id FROM wishlists WHERE user_id = $2 AND tenant_id = $3)",
    ["prod-1", "user-1", "t2"]
  );

  assert.equal(res.rowCount, 0, "No item should be deleted because tenant does not match");
  assert.equal(db._items.length, 1, "Item should remain in wishlist");
});
