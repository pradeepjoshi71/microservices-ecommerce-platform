import express from "express";
import { z, requireInternalToken, createServiceClient } from "@msep/shared";
import { syncFullCatalog } from "../services/indexer.js";

const searchSchema = z.object({
  q: z.string().optional(),
  category: z.string().optional(),
  minPrice: z.coerce.number().nonnegative().optional(),
  maxPrice: z.coerce.number().nonnegative().optional(),
  sortBy: z.enum(["price_asc", "price_desc", "relevance", "date", "newest"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(10),
  hybrid: z.preprocess((val) => val === "true" || val === true, z.boolean()).default(false)
});

const embeddingClient = createServiceClient({
  baseURL: process.env.EMBEDDING_SERVICE_URL || "http://embedding-service:4025"
});

export function createSearchRouter({ openSearchClient, pool, internalServiceToken, logger }) {
  const router = express.Router();

  /**
   * GET /search
   * Executes keyword search with filtering, sorting, pagination, and facets.
   * If hybrid=true is supplied, merges OpenSearch + Vector Search using RRF.
   */
  router.get("/", async (req, res) => {
    try {
      const query = searchSchema.parse(req.query);

      const from = (query.page - 1) * query.limit;
      const size = query.limit;

      // Handle Hybrid Search merging
      if (query.hybrid && query.q) {
        // 1. Fetch keyword search results from OpenSearch (fetching up to 100 candidates)
        const keywordRes = await openSearchClient.search({
          q: query.q,
          category: query.category,
          minPrice: query.minPrice,
          maxPrice: query.maxPrice,
          sortBy: query.sortBy,
          from: 0,
          size: 100
        });

        // 2. Fetch vector search results from embedding-service
        let vectorMatches = [];
        try {
          const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
          const vectorRes = await embeddingClient.post("/embeddings/vector-search", {
            text: query.q,
            tenantId,
            limit: 100
          });
          vectorMatches = vectorRes.data?.results || [];
        } catch (embErr) {
          logger.error({ event: "search.hybrid.vector_failed", message: embErr.message });
          // Fall back gracefully to keyword search alone
          vectorMatches = [];
        }

        // 3. Resolve vector match products from OpenSearch
        let vectorProducts = [];
        if (vectorMatches.length > 0) {
          const vectorIds = vectorMatches.map((vm) => vm.productId);
          vectorProducts = await openSearchClient.fetchProductsByIds(vectorIds);
        }
        const vectorProductsMap = new Map(vectorProducts.map((p) => [p.id, p]));

        // 4. Perform Reciprocal Rank Fusion (RRF)
        const rrfScores = new Map();

        // Score keyword results
        keywordRes.products.forEach((product, idx) => {
          const rank = idx + 1;
          rrfScores.set(product.id, {
            product,
            score: 1 / (60 + rank)
          });
        });

        // Score vector results
        vectorMatches.forEach((match, idx) => {
          const rank = idx + 1;
          const product = vectorProductsMap.get(match.productId);
          if (!product) return;

          if (rrfScores.has(product.id)) {
            rrfScores.get(product.id).score += 1 / (60 + rank);
          } else {
            rrfScores.set(product.id, {
              product,
              score: 1 / (60 + rank)
            });
          }
        });

        // Sort blended results by RRF score descending
        const blended = Array.from(rrfScores.values())
          .sort((a, b) => b.score - a.score)
          .map((entry) => entry.product);

        const total = blended.length;
        const paginated = blended.slice(from, from + size);
        const totalPages = Math.ceil(total / query.limit);

        res.json({
          products: paginated,
          total,
          page: query.page,
          limit: query.limit,
          pages: totalPages,
          facets: keywordRes.facets
        });
        return;
      }

      // Default: Keyword search only
      const result = await openSearchClient.search({
        q: query.q,
        category: query.category,
        minPrice: query.minPrice,
        maxPrice: query.maxPrice,
        sortBy: query.sortBy,
        from,
        size
      });

      const totalPages = Math.ceil(result.total / query.limit);

      res.json({
        products: result.products,
        total: result.total,
        page: query.page,
        limit: query.limit,
        pages: totalPages,
        facets: result.facets
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({
          error: { message: error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join(", ") }
        });
        return;
      }

      logger.error({ event: "search.query.failed", message: error.message });
      res.status(500).json({ error: { message: "Search execution failed" } });
    }
  });

  /**
   * POST /search/internal/sync
   * Triggers the full catalog re-indexing pipeline.
   * Requires internal service token.
   */
  router.post(
    "/internal/sync",
    requireInternalToken(internalServiceToken),
    async (req, res) => {
      try {
        const count = await syncFullCatalog(pool, openSearchClient, logger);
        res.json({
          success: true,
          message: "Catalog synced successfully",
          syncedCount: count
        });
      } catch (error) {
        res.status(500).json({ error: { message: error.message } });
      }
    }
  );

  return router;
}
