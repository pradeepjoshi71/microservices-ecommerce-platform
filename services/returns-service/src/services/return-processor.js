import { randomUUID } from "node:crypto";
import { transition, RETURN_STATUS } from "./return-state-machine.js";

/**
 * Return Processor
 *
 * Orchestrates the full APPROVED → PROCESSING → COMPLETED flow:
 *   1. Transition return_request to PROCESSING
 *   2. Call payment-service POST /payments/refund
 *   3. On success: call commission-service reversal, inventory restock
 *   4. Publish return.completed event
 *   5. Transition to COMPLETED
 *   6. On ambiguous payment: register with reconciliation-service
 *   7. On hard failure: transition back to APPROVED (retryable)
 *
 * @param {object} opts
 * @param {object} opts.pool               - pg pool
 * @param {object} opts.paymentClient      - axios-style client for payment-service
 * @param {object} opts.commissionClient   - axios-style client for commission-service
 * @param {object} opts.inventoryClient    - axios-style client for inventory-service
 * @param {object} opts.reconciliationClient - axios-style client for reconciliation-service
 * @param {object} opts.rabbitMq           - RabbitMQ publisher
 * @param {string} opts.internalToken      - x-internal-token value
 * @param {object} opts.logger             - pino logger
 * @param {object} opts.returnRequest      - the return_requests row
 */
export async function processApprovedReturn({
  pool,
  paymentClient,
  commissionClient,
  inventoryClient,
  reconciliationClient,
  rabbitMq,
  internalToken,
  logger,
  returnRequest
}) {
  const {
    id: returnId,
    tenant_id: tenantId,
    order_id: orderId,
    customer_id: customerId,
    refund_amount: refundAmount,
    currency,
    payment_reference: paymentReference
  } = returnRequest;

  const internalHeaders = {
    "x-internal-token": internalToken,
    "x-tenant-id": tenantId
  };

  // ── Step 1: transition to PROCESSING ────────────────────────────────────
  await pool.query(
    `UPDATE return_requests
       SET status = $1, updated_at = NOW()
     WHERE id = $2`,
    [RETURN_STATUS.PROCESSING, returnId]
  );

  logger.info({ event: "return.processing.started", returnId, orderId });

  // ── Step 2: call payment-service refund ─────────────────────────────────
  let paymentResult;
  try {
    const idempotencyKey = `refund-${returnId}`;
    const payRes = await paymentClient.post(
      "/payments/refund",
      { paymentId: paymentReference, idempotencyKey },
      { headers: internalHeaders }
    );
    paymentResult = payRes.data.payment;
  } catch (err) {
    logger.error({ event: "return.refund.payment_error", returnId, error: err.message });
    // Revert to APPROVED so the request is retryable
    await pool.query(
      `UPDATE return_requests SET status = $1, updated_at = NOW() WHERE id = $2`,
      [RETURN_STATUS.APPROVED, returnId]
    );
    throw err;
  }

  // ── Step 2a: Ambiguous refund — hand off to reconciliation ───────────────
  if (paymentResult.status === "pending_verification") {
    logger.warn({ event: "return.refund.ambiguous", returnId, paymentId: paymentResult.paymentId });

    try {
      await reconciliationClient.post(
        "/reconciliation/internal/reconciliation/ambiguous-orders",
        {
          orderId: returnId,            // re-using the ambiguous_orders table; returnId tracks the entity
          reason: `refund_pending_verification:${paymentResult.paymentId}`,
          type: "refund"
        },
        { headers: internalHeaders }
      );
    } catch (recErr) {
      logger.error({ event: "return.refund.reconciliation_register_failed", returnId, error: recErr.message });
    }

    // Leave in PROCESSING — reconciliation scheduler will complete it
    return { status: "ambiguous", paymentResult };
  }

  // ── Step 2b: Hard payment failure ─────────────────────────────────────────
  if (paymentResult.status !== "refunded") {
    logger.error({ event: "return.refund.failed", returnId, status: paymentResult.status });
    await pool.query(
      `UPDATE return_requests SET status = $1, updated_at = NOW() WHERE id = $2`,
      [RETURN_STATUS.APPROVED, returnId]
    );
    throw new Error(`Refund failed with status: ${paymentResult.status}`);
  }

  // ── Step 3: Commission reversal ──────────────────────────────────────────
  try {
    await commissionClient.post(
      "/commissions/ledger/reversal",
      { orderId, tenantId },
      { headers: internalHeaders }
    );
  } catch (commErr) {
    // Non-fatal: log and continue; commission reversal can be reconciled separately
    logger.error({ event: "return.commission_reversal.failed", returnId, error: commErr.message });
  }

  // ── Step 4: Inventory restock ────────────────────────────────────────────
  // Note: quantity is not stored on return_requests in MVP (full-order refund).
  // The restock call is best-effort; a future phase can track quantities per item.
  try {
    if (returnRequest.restock_items) {
      for (const item of returnRequest.restock_items) {
        await inventoryClient.post(
          "/inventory/internal/restock",
          { productId: item.productId, quantity: item.quantity, reason: "return_completed" },
          { headers: internalHeaders }
        );
      }
    }
  } catch (invErr) {
    logger.error({ event: "return.restock.failed", returnId, error: invErr.message });
  }

  // ── Step 5: Publish return.completed event ───────────────────────────────
  try {
    await rabbitMq.publish("return.completed", {
      id: randomUUID(),
      specversion: "1.0",
      type: "return.completed",
      source: "returns-service",
      time: new Date().toISOString(),
      tenantId,
      data: {
        returnId,
        orderId,
        customerId,
        refundAmount,
        currency,
        paymentId: paymentResult.paymentId
      }
    });
  } catch (pubErr) {
    logger.error({ event: "return.event.publish_failed", returnId, error: pubErr.message });
  }

  // ── Step 6: Transition to COMPLETED ─────────────────────────────────────
  await pool.query(
    `UPDATE return_requests
       SET status = $1, updated_at = NOW()
     WHERE id = $2`,
    [RETURN_STATUS.COMPLETED, returnId]
  );

  logger.info({ event: "return.completed", returnId, orderId, refundAmount });

  return { status: "completed", paymentResult };
}
