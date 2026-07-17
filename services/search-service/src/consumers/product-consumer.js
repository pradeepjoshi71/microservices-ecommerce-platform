/**
 * Subscribe to product.created/updated events.
 * Listens to RabbitMQ events and syncs updates to OpenSearch.
 *
 * @param {object} rabbitMq - createRabbitMqClient instance
 * @param {object} openSearchClient - createOpenSearchClient instance
 * @param {object} logger - pino logger
 */
export async function startProductConsumer(rabbitMq, openSearchClient, logger) {
  await rabbitMq.consume({
    queue: "search-service.product-sync",
    bindings: ["product.created", "product.updated"],
    onMessage: async (payload, routingKey) => {
      try {
        const product = payload.data || payload;

        if (!product || !product.id) {
          logger.warn({ event: "search.consumer.invalid_payload", routingKey, payload });
          return;
        }

        logger.info({ event: "search.consumer.event_received", routingKey, productId: product.id });

        if (product.status === "active") {
          await openSearchClient.indexProduct(product);
          logger.info({ event: "search.consumer.indexed", productId: product.id });
        } else {
          // If status is inactive or deleted, we can delete it from OpenSearch index if needed.
          // For now, we only care about indexing active products.
          logger.info({ event: "search.consumer.skipped", productId: product.id, status: product.status });
        }
      } catch (error) {
        logger.error({
          event: "search.consumer.failed",
          routingKey,
          message: error.message,
          payload
        });
      }
    }
  });

  logger.info({ event: "search.consumer.started" });
}
