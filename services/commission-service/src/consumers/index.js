import { createRabbitMqClient } from "@msep/shared";
import { config } from "../config.js";

export function getEventData(payload) {
  if (payload && payload.specversion && payload.data !== undefined) {
    return payload.data;
  }
  return payload;
}

export async function startCommissionConsumer(pool, logger) {
  const rabbitMq = await createRabbitMqClient({
    url: config.RABBITMQ_URL || "amqp://guest:guest@localhost:5672",
    serviceName: config.SERVICE_NAME,
    logger
  });

  await rabbitMq.consume({
    queue: "commission-order-paid-queue",
    bindings: ["order.paid"],
    onMessage: async (payload, routingKey) => {
      try {
        const data = getEventData(payload);
        const tenantId = data.tenantId || "00000000-0000-0000-0000-000000000000";
        logger.info({ event: "commission.order_paid.received", orderId: data.orderId });

        const gross = Number(data.totalAmount || 0);
        const commission = gross * 0.10;
        await pool.query(
          `INSERT INTO commission_ledger (tenant_id, seller_id, order_id, product_id, gross_amount, commission_amount, rate_applied)
           VALUES ($1, $2, $3, $4, $5, $6, 0.10)`,
          [tenantId, "default-seller", data.orderId, "default-product", gross, commission]
        );
      } catch (err) {
        logger.error({ event: "commission.processing.failed", error: err.message });
      }
    }
  });

  return rabbitMq;
}
