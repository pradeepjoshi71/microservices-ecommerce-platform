import { generateMockEmbedding } from "../routes/embeddings.js";

/**
 * Subscribe to product.created and product.updated events.
 * Generates and upserts vector embeddings for products.
 *
 * @param {object} rabbitMq - createRabbitMqClient instance
 * @param {import('pg').Pool} pool - Database pool
 * @param {object} logger - Pino logger
 */
export async function startProductConsumer(rabbitMq, pool, logger) {
  await rabbitMq.consume({
    queue: "embedding-service.product-sync",
    bindings: ["product.created", "product.updated"],
    onMessage: async (payload, routingKey) => {
      const product = payload.data || payload;

      if (!product || !product.id) {
        logger.warn({ event: "embedding.consumer.invalid_payload", routingKey, payload });
        return;
      }

      logger.info({ event: "embedding.consumer.event_received", routingKey, productId: product.id });

      const name = product.name || "";
      const description = product.description || "";
      const textToEmbed = `${name} ${description}`.trim();

      if (!textToEmbed) {
        logger.warn({ event: "embedding.consumer.empty_text", productId: product.id });
        return;
      }

      // Generate embedding vector
      const vector = generateMockEmbedding(textToEmbed);

      const client = await pool.connect();
      try {
        const tenantId = product.tenantId || "00000000-0000-0000-0000-000000000000";

        await client.query(
          `
            INSERT INTO product_embeddings (product_id, tenant_id, embedding, updated_at)
            VALUES ($1, $2, $3, NOW())
            ON CONFLICT (tenant_id, product_id) DO UPDATE
            SET embedding = EXCLUDED.embedding,
                updated_at = NOW()
          `,
          [product.id, tenantId, vector]
        );

        logger.info({ event: "embedding.consumer.synced", productId: product.id });
      } catch (err) {
        logger.error({
          event: "embedding.consumer.db_failed",
          productId: product.id,
          message: err.message
        });
      } finally {
        client.release();
      }
    }
  });

  logger.info({ event: "embedding.consumer.started" });
}
