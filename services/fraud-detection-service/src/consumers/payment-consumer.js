import { createRabbitMqClient } from "@msep/shared";
import { config } from "../config.js";

export function getEventData(payload) {
  if (payload && payload.specversion && payload.data !== undefined) {
    return payload.data;
  }
  return payload || {};
}

/**
 * Handles payment.authorized events: calculates risk score, determines decision,
 * and persists the fraud assessment result.
 */
export async function handlePaymentAuthorizedEvent(dbPool, payload, logger = console) {
  const data = getEventData(payload);
  const tenantId = data.tenantId || data.tenant_id || payload.tenantId || "00000000-0000-0000-0000-000000000000";
  const userId = data.userId || data.user_id || payload.userId || "anonymous";
  const orderId = data.orderId || data.order_id || payload.orderId || null;
  const amount = Number(data.amount || payload.amount || 0);

  let riskScore = 0.05;
  const riskFactors = [];

  if (amount > 10000) {
    riskScore += 0.85;
    riskFactors.push("EXTREME_TRANSACTION_AMOUNT");
  } else if (amount > 5000) {
    riskScore += 0.45;
    riskFactors.push("HIGH_TRANSACTION_AMOUNT");
  }

  if (data.isVelocitySpike || payload.isVelocitySpike) {
    riskScore += 0.35;
    riskFactors.push("RAPID_TRANSACTION_VELOCITY");
  }

  let decision = "ALLOW";
  if (riskScore >= 0.80) {
    decision = "BLOCK";
  } else if (riskScore >= 0.40) {
    decision = "REVIEW";
  }

  let assessmentId = `fraud-event-${Date.now()}`;

  if (dbPool) {
    const res = await dbPool.query(
      `INSERT INTO fraud_assessments (tenant_id, user_id, order_id, risk_score, decision, risk_factors, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        tenantId,
        userId,
        orderId,
        riskScore,
        decision,
        JSON.stringify(riskFactors),
        JSON.stringify({ amount, eventType: payload.type || "payment.authorized" })
      ]
    );
    if (res.rows.length > 0) {
      assessmentId = res.rows[0].id;
    }
  }

  if (logger && logger.info) {
    logger.info({
      event: "fraud.assessment.created",
      assessmentId,
      tenantId,
      userId,
      orderId,
      riskScore,
      decision,
      riskFactors
    });
  }

  return {
    id: assessmentId,
    tenantId,
    userId,
    orderId,
    riskScore,
    decision,
    riskFactors
  };
}

/**
 * Starts RabbitMQ consumer listening for payment.authorized events.
 */
export async function startPaymentConsumer(dbPool, logger = console) {
  const rabbitMq = await createRabbitMqClient({
    url: config.RABBITMQ_URL || "amqp://guest:guest@localhost:5672",
    serviceName: config.SERVICE_NAME,
    logger
  });

  await rabbitMq.consume({
    queue: "fraud-service.payment-authorized",
    bindings: ["payment.authorized"],
    onMessage: async (payload) => {
      try {
        await handlePaymentAuthorizedEvent(dbPool, payload, logger);
      } catch (err) {
        if (logger && logger.error) {
          logger.error({ event: "fraud.consumer.failed", error: err.message });
        }
      }
    }
  });

  return rabbitMq;
}
