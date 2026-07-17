/**
 * Product Indexing Pipeline
 * Reads existing catalog products from catalog_db and performs a bulk sync into OpenSearch.
 *
 * @param {import('pg').Pool} pool - pg connection pool to catalog_db
 * @param {object} openSearchClient - createOpenSearchClient instance
 * @param {object} logger - pino logger
 * @returns {Promise<number>} Number of synced products
 */
export async function syncFullCatalog(pool, openSearchClient, logger) {
  logger.info({ event: "search.sync.started" });

  const client = await pool.connect();
  try {
    // Retrieve all active products
    const result = await client.query(
      `
        SELECT id, sku, name, description, category, price, currency, image_url, status, tenant_id, seller_id, created_at, updated_at
        FROM products
        WHERE status = 'active'
        ORDER BY created_at DESC
      `
    );

    const products = result.rows;
    logger.info({ event: "search.sync.fetched", count: products.length });

    if (products.length > 0) {
      await openSearchClient.bulkIndexProducts(products);
      logger.info({ event: "search.sync.completed", count: products.length });
    } else {
      logger.info({ event: "search.sync.skipped", reason: "catalog is empty" });
    }

    return products.length;
  } catch (error) {
    logger.error({ event: "search.sync.failed", message: error.message });
    throw error;
  } finally {
    client.release();
  }
}
