import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatWishlistItem(row) {
  return {
    id: row.id,
    wishlistId: row.wishlist_id,
    productId: row.product_id,
    sku: row.sku,
    createdAt: row.created_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const addWishlistItemSchema = z.object({
  productId: z.string().uuid(),
  sku: z.string().min(1)
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * GET /wishlists/me
 * Retrieves current user's wishlist and items. Auto-creates wishlist if missing.
 */
router.get("/me", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Upsert wishlist
    const wishlistRes = await client.query(
      `
        INSERT INTO wishlists (tenant_id, user_id)
        VALUES ($1, $2)
        ON CONFLICT (tenant_id, user_id) DO UPDATE
          SET updated_at = NOW()
        RETURNING *
      `,
      [tenantId, userId]
    );

    const wishlist = wishlistRes.rows[0];

    // Fetch items
    const itemsRes = await client.query(
      `SELECT * FROM wishlist_items WHERE wishlist_id = $1 ORDER BY created_at DESC`,
      [wishlist.id]
    );

    await client.query("COMMIT");

    res.json({
      wishlist: {
        id: wishlist.id,
        tenantId: wishlist.tenant_id,
        userId: wishlist.user_id,
        items: itemsRes.rows.map(formatWishlistItem)
      }
    });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: { message: "Unable to retrieve wishlist" } });
  } finally {
    client.release();
  }
});

/**
 * POST /wishlists/items
 * Adds a product to the user's wishlist.
 */
router.post("/items", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const payload = addWishlistItemSchema.parse(req.body);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // 1. Get or create wishlist
      const wishlistRes = await client.query(
        `
          INSERT INTO wishlists (tenant_id, user_id)
          VALUES ($1, $2)
          ON CONFLICT (tenant_id, user_id) DO UPDATE
            SET updated_at = NOW()
          RETURNING *
        `,
        [tenantId, userId]
      );
      const wishlist = wishlistRes.rows[0];

      // 2. Insert item (handling duplicate conflict)
      const result = await client.query(
        `
          INSERT INTO wishlist_items (wishlist_id, product_id, sku)
          VALUES ($1, $2, $3)
          ON CONFLICT (wishlist_id, product_id) DO UPDATE
            SET sku = EXCLUDED.sku -- Update sku if product already wishlisted
          RETURNING *
        `,
        [wishlist.id, payload.productId, payload.sku]
      );

      await client.query("COMMIT");
      res.status(201).json({ item: formatWishlistItem(result.rows[0]) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to add item to wishlist" } });
  }
});

/**
 * DELETE /wishlists/items/:productId
 * Removes a product from the user's wishlist.
 */
router.delete("/items/:productId", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const result = await pool.query(
      `
        DELETE FROM wishlist_items
        WHERE product_id = $1
          AND wishlist_id = (SELECT id FROM wishlists WHERE user_id = $2 AND tenant_id = $3)
        RETURNING id
      `,
      [req.params.productId, userId, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Item not found in wishlist" } });
      return;
    }

    res.json({ message: "Item removed from wishlist successfully" });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to remove item from wishlist" } });
  }
});

app.use("/wishlists", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
  },
  onShutdown: async () => {
    await pool.end();
  }
});

export { app, pool };
