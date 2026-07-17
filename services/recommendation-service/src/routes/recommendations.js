import express from "express";
import { z, createServiceClient } from "@msep/shared";
import { getFrequentlyBoughtTogether } from "../services/co-occurrence.js";

const recommendationSchema = z.object({
  productId: z.string().uuid("Invalid product ID format"),
  type: z.enum(["similar", "frequently-bought-together", "unified"]).default("unified"),
  limit: z.coerce.number().int().positive().default(5)
});

export function createRecommendationsRouter({ pool, embeddingServiceUrl, logger }) {
  const router = express.Router();

  const embeddingClient = createServiceClient({
    baseURL: embeddingServiceUrl
  });

  /**
   * GET /recommendations
   * Unified recommendations endpoint.
   */
  router.get("/", async (req, res) => {
    try {
      const query = recommendationSchema.parse(req.query);
      const { productId, type, limit } = query;
      const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";

      // 1. Similar Products only
      if (type === "similar") {
        try {
          const embRes = await embeddingClient.post("/embeddings/similar-products", {
            productId,
            tenantId,
            limit
          });
          const results = (embRes.data?.results || []).map((item) => ({
            ...item,
            source: "similar"
          }));
          res.json({ recommendations: results });
          return;
        } catch (err) {
          logger.error({ event: "recommendations.similar.failed", productId, message: err.message });
          res.json({ recommendations: [] });
          return;
        }
      }

      // 2. Frequently Bought Together only
      if (type === "frequently-bought-together") {
        try {
          const results = await getFrequentlyBoughtTogether(pool, productId, limit);
          res.json({
            recommendations: results.map((item) => ({
              ...item,
              source: "frequently-bought-together"
            }))
          });
          return;
        } catch (err) {
          logger.error({ event: "recommendations.co_occurrence.failed", productId, message: err.message });
          res.json({ recommendations: [] });
          return;
        }
      }

      // 3. Unified Blending (Default)
      // Retrieves Frequently Bought Together first, filling remaining slots with Similar Products.
      let coBought = [];
      try {
        coBought = await getFrequentlyBoughtTogether(pool, productId, limit);
      } catch (err) {
        logger.error({ event: "recommendations.unified.co_occurrence.failed", productId, message: err.message });
      }

      const coBoughtIds = new Set(coBought.map((item) => item.productId));
      let similar = [];

      if (coBought.length < limit) {
        try {
          const embRes = await embeddingClient.post("/embeddings/similar-products", {
            productId,
            tenantId,
            limit: limit - coBought.length
          });
          similar = embRes.data?.results || [];
        } catch (err) {
          logger.error({ event: "recommendations.unified.similar.failed", productId, message: err.message });
        }
      }

      const unified = [
        ...coBought.map((item) => ({ ...item, source: "frequently-bought-together" })),
        ...similar
          .filter((item) => !coBoughtIds.has(item.productId))
          .map((item) => ({ ...item, source: "similar" }))
      ].slice(0, limit);

      res.json({ recommendations: unified });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }

      logger.error({ event: "recommendations.failed", message: error.message });
      res.status(500).json({ error: { message: "Failed to load recommendations" } });
    }
  });

  return router;
}
