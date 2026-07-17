/**
 * Frequently Bought Together Engine
 * Computes recommendations by analyzing order co-occurrence patterns in order_db.
 *
 * @param {import('pg').Pool} pool - pg connection pool to order_db
 * @param {string} productId - Target product ID
 * @param {number} limit - Maximum recommendations to return
 * @returns {Promise<Array<{ productId: string, score: number }>>} co-occurrence recommendation items
 */
export async function getFrequentlyBoughtTogether(pool, productId, limit = 5) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `
        SELECT co_product_id AS product_id, count AS co_occurrence
        FROM product_co_occurrences
        WHERE product_id = $1
        ORDER BY count DESC
        LIMIT $2
      `,
      [productId, limit]
    );

    return result.rows.map((row) => ({
      productId: row.product_id,
      score: Number(row.co_occurrence)
    }));
  } catch (error) {
    throw new Error(`Co-occurrence calculation failed: ${error.message}`);
  } finally {
    client.release();
  }
}
