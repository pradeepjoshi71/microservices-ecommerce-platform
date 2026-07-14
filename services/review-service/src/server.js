import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createServiceApp,
  createServiceClient,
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
const orderClient = createServiceClient({ baseURL: config.ORDER_SERVICE_URL });

// ─── Helpers ────────────────────────────────────────────────────────────────

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({ error: { message: "Missing or invalid admin key" } });
    return false;
  }
  return true;
}

function formatReview(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    productId: row.product_id,
    rating: row.rating,
    comment: row.comment,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ─── Schemas ────────────────────────────────────────────────────────────────

const createReviewSchema = z.object({
  productId: z.string().uuid(),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().optional().nullable()
});

const updateReviewStatusSchema = z.object({
  status: z.enum(["pending", "approved", "rejected"])
});

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * POST /reviews
 * Create a review. Gated by verified purchase check.
 */
router.post("/", authMiddleware, async (req, res) => {
  const logger = withRequestContext(app.locals.logger);
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  const userId = req.user.sub;

  try {
    const payload = createReviewSchema.parse(req.body);

    // Verified purchase check: call order-service internal verified-purchase endpoint
    let verified = false;
    try {
      const response = await orderClient.get(
        `/orders/internal/verified-purchase?userId=${userId}&productId=${payload.productId}`,
        {
          headers: {
            "x-internal-token": config.INTERNAL_SERVICE_TOKEN,
            "x-tenant-id": tenantId
          }
        }
      );
      verified = response.data.verified;
    } catch (err) {
      logger.error({ event: "order_service.verification.failed", error: err.message });
      // Fail closed: if we can't verify, reject
      res.status(500).json({ error: { message: "Unable to verify purchase" } });
      return;
    }

    if (!verified) {
      res.status(400).json({
        error: { message: "Only verified purchasers can review this product" }
      });
      return;
    }

    const result = await pool.query(
      `
        INSERT INTO reviews (tenant_id, user_id, product_id, rating, comment, status)
        VALUES ($1, $2, $3, $4, $5, 'pending')
        RETURNING *
      `,
      [tenantId, userId, payload.productId, payload.rating, payload.comment || null]
    );

    res.status(201).json({ review: formatReview(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    if (error.code === "23505") {
      res.status(409).json({ error: { message: "You have already reviewed this product" } });
      return;
    }
    logger.error({ event: "review.creation.failed", error: error.message });
    res.status(500).json({ error: { message: "Unable to submit review" } });
  }
});

/**
 * GET /reviews/product/:productId
 * List all approved reviews for a product.
 */
router.get("/product/:productId", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `
        SELECT * FROM reviews
        WHERE product_id = $1
          AND tenant_id = $2
          AND status = 'approved'
        ORDER BY created_at DESC
      `,
      [req.params.productId, tenantId]
    );

    res.json({ reviews: result.rows.map(formatReview) });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to fetch reviews" } });
  }
});

/**
 * GET /reviews/product/:productId/rating
 * Returns average rating and total counts for a product.
 */
router.get("/product/:productId/rating", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const result = await pool.query(
      `
        SELECT COALESCE(AVG(rating), 0) as avg_rating, COUNT(*) as count
        FROM reviews
        WHERE product_id = $1
          AND tenant_id = $2
          AND status = 'approved'
      `,
      [req.params.productId, tenantId]
    );

    const row = result.rows[0];
    res.json({
      productId: req.params.productId,
      averageRating: Math.round(Number(row.avg_rating) * 100) / 100,
      totalReviews: parseInt(row.count, 10)
    });
  } catch (_error) {
    res.status(500).json({ error: { message: "Unable to compute rating aggregation" } });
  }
});

/**
 * PUT /reviews/:id/status
 * Update moderation status of a review (admin only).
 */
router.put("/:id/status", async (req, res) => {
  if (!assertAdminKey(req, res)) return;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

  try {
    const payload = updateReviewStatusSchema.parse(req.body);

    const result = await pool.query(
      `
        UPDATE reviews
        SET status = $1, updated_at = NOW()
        WHERE id = $2 AND tenant_id = $3
        RETURNING *
      `,
      [payload.status, req.params.id, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: { message: "Review not found" } });
      return;
    }

    res.json({ review: formatReview(result.rows[0]) });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({ error: { message: error.errors.map((e) => e.message).join(", ") } });
      return;
    }
    res.status(500).json({ error: { message: "Unable to update review status" } });
  }
});

app.use("/reviews", router);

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
