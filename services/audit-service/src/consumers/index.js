import { createRabbitMqClient } from "@msep/shared";
import { config } from "../config.js";

export function getEventData(payload) {
  if (payload && payload.specversion && payload.data !== undefined) {
    return payload.data;
  }
  return payload;
}

export async function startAuditConsumer(pool, logger) {
  const rabbitMq = await createRabbitMqClient({
    url: config.RABBITMQ_URL || "amqp://guest:guest@localhost:5672",
    serviceName: config.SERVICE_NAME,
    logger
  });

  await rabbitMq.consume({
    queue: "audit-service.events",
    bindings: [
      "order.*",
      "payment.*",
      "reconciliation.*",
      "return.*",
      "commission.reversed"
    ],
    onMessage: async (payload, routingKey) => {
      try {
        const data = getEventData(payload);
        const tenantId = data.tenantId || payload.tenantId || "00000000-0000-0000-0000-000000000000";
        const eventType = payload.type || routingKey;
        const actorId = payload.source || "system-audit";
        
        await pool.query(
          `INSERT INTO audit_events (tenant_id, event_type, actor_id, actor_email, action, status, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            tenantId,
            eventType,
            actorId,
            data.actorEmail || "system@msep.internal",
            data.action || routingKey,
            data.status || "SUCCESS",
            JSON.stringify(data)
          ]
        );
      } catch (err) {
        logger.error({ event: "audit.consumer.failed", error: err.message });
      }
    }
  });

  return rabbitMq;
}
