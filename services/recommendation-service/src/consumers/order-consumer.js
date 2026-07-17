/**
 * Order Paid Event Consumer
 * Subscribes to order.paid events to build and maintain the product co-occurrence read model.
 *
 * @param {object} rabbitMq - createRabbitMqClient instance
 * @param {import('pg').Pool} pool - Database pool
 * @param {object} logger - Pino logger
 */
export async function startOrderConsumer(rabbitMq, pool, logger) {
  await rabbitMq.consume({
    queue: "recommendation-service.order-sync",
    bindings: ["order.paid"],
    onMessage: async (payload, routingKey) => {
      // support both CloudEvents enveloped payload (.data) and raw objects
      const eventData = payload.data || payload;

      if (!eventData || !eventData.orderId || !Array.isArray(eventData.items)) {
        logger.warn({ event: "recommendations.consumer.invalid_payload", routingKey, payload });
        return;
      }

      const tenantId = eventData.tenantId || "00000000-0000-0000-0000-000000000000";
      const items = eventData.items;

      logger.info({
        event: "recommendations.consumer.order_paid_received",
        orderId: eventData.orderId,
        itemsCount: items.length
      });

      // Filter to unique product IDs present in the order
      const productIds = Array.from(new Set(items.map((item) => item.productId).filter(Boolean)));

      if (productIds.length < 2) {
        // No co-occurrences possible with 0 or 1 items
        return;
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        // Insert co-occurrence pairs bidirectionally
        for (let i = 0; i < productIds.length; i++) {
          for (let j = 0; j < productIds.length; j++) {
            if (i === j) continue;
            const p1 = productIds[i];
            const p2 = productIds[j];

            await client.query(
              `
                INSERT INTO product_co_occurrences (product_id, co_product_id, tenant_id, count, updated_at)
                VALUES ($1, $2, $3, 1, NOW())
                ON CONFLICT (tenant_id, product_id, co_product_id) DO UPDATE
                SET count = product_co_occurrences.count + 1,
                    updated_at = NOW()
              `,
              [p1, p2, tenantId]
            );
          }
        }

        await client.query("COMMIT");
        logger.info({
          event: "recommendations.read_model.updated",
          orderId: eventData.orderId,
          uniqueProducts: productIds.length
        });
      } catch (err) {
        await client.query("ROLLBACK");
        logger.error({
          event: "recommendations.read_model.update_failed",
          orderId: eventData.orderId,
          message: err.message
        });
      } finally {
        client.release();
      }
    }
  });

  logger.info({ event: "recommendations.order_consumer.started" });
}
