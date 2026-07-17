import express from "express";
import { z } from "@msep/shared";

/**
 * Generates a deterministic unit vector of size 1536 based on the text hash.
 * 
 * @param {string} text - text to embed
 * @returns {number[]} unit vector array of length 1536
 */
export function generateMockEmbedding(text) {
  const result = [];
  const len = 1536;

  // Compute a simple deterministic hash code
  let seed = 0;
  for (let i = 0; i < text.length; i++) {
    seed = (seed * 31 + text.charCodeAt(i)) & 0xffffffff;
  }

  // Linear Congruential Generator (LCG) to generate deterministic values
  let state = seed;
  for (let i = 0; i < len; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    const val = (state / 0x7fffffff) * 2 - 1; // map to [-1.0, 1.0]
    result.push(val);
  }

  // Normalize vector to unit length
  const sumSquares = result.reduce((sum, v) => sum + v * v, 0);
  const magnitude = Math.sqrt(sumSquares) || 1;

  return result.map((val) => Number((val / magnitude).toFixed(6)));
}

export function createEmbeddingsRouter(pool) {
  const router = express.Router();

  /**
   * POST /embeddings
   * Text-to-vector generation endpoint.
   */
  router.post("/", async (req, res) => {
    try {
      const payload = z.object({ text: z.string().min(1, "Text is required") }).parse(req.body);
      const embedding = generateMockEmbedding(payload.text);

      res.json({
        embedding,
        dimensions: embedding.length
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(500).json({ error: { message: "Embedding generation failed" } });
    }
  });

  /**
   * POST /embeddings/vector-search
   * Runs similarity query against the database using dot_product function.
   */
  router.post("/vector-search", async (req, res) => {
    try {
      const payload = z.object({
        text: z.string().min(1, "Text is required"),
        tenantId: z.string().uuid().optional(),
        limit: z.coerce.number().int().positive().default(10)
      }).parse(req.body);

      const tenantId = payload.tenantId || req.tenantId || "00000000-0000-0000-0000-000000000000";
      const vector = generateMockEmbedding(payload.text);

      const result = await pool.query(
        `
          SELECT product_id, dot_product(embedding, $1::double precision[]) AS similarity
          FROM product_embeddings
          WHERE tenant_id = $2
          ORDER BY similarity DESC
          LIMIT $3
        `,
        [vector, tenantId, payload.limit]
      );

      res.json({
        results: result.rows.map((row) => ({
          productId: row.product_id,
          score: Number(row.similarity)
        }))
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(500).json({ error: { message: error.message || "Vector search failed" } });
    }
  });

  /**
   * POST /embeddings/similar-products
   * Finds products similar to the given productId based on dot product of embeddings.
   */
  router.post("/similar-products", async (req, res) => {
    try {
      const payload = z.object({
        productId: z.string().uuid("Invalid product ID format"),
        tenantId: z.string().uuid().optional(),
        limit: z.coerce.number().int().positive().default(10)
      }).parse(req.body);

      const tenantId = payload.tenantId || req.tenantId || "00000000-0000-0000-0000-000000000000";

      const result = await pool.query(
        `
          SELECT product_id, dot_product(embedding, (SELECT embedding FROM product_embeddings WHERE product_id = $1 AND tenant_id = $2)) AS similarity
          FROM product_embeddings
          WHERE product_id != $1 AND tenant_id = $2
          ORDER BY similarity DESC
          LIMIT $3
        `,
        [payload.productId, tenantId, payload.limit]
      );

      res.json({
        results: result.rows.map((row) => ({
          productId: row.product_id,
          score: Number(row.similarity)
        }))
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(500).json({ error: { message: error.message || "Similar products query failed" } });
    }
  });

  return router;
}
