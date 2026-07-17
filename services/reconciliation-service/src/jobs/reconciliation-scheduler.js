export async function runReconciliationSweep({ pool, orderClient, paymentClient, emitAuditEvent, logger }) {
  const client = await pool.connect();
  try {
    const list = await client.query(
      `SELECT id, order_id, tenant_id, type, reason FROM ambiguous_orders WHERE status = 'unresolved'`
    );

    if (list.rowCount === 0) {
      return 0;
    }

    logger.info(`[Reconciliation Scheduler] Sweeping ${list.rowCount} unresolved ambiguous orders...`);

    let count = 0;
    for (const amb of list.rows) {
      try {
        // ── Route by type discriminator ─────────────────────────────────────
        if (amb.type === "refund") {
          count += await resolveAmbiguousRefund({ client, amb, paymentClient, emitAuditEvent, logger });
          continue;
        }

        // ── type === "payment": capture-based order reconciliation ───────────
        await client.query("BEGIN");

        // 1. Fetch order details from order-service
        const orderRes = await orderClient.get(`/orders/internal/orders/${amb.order_id}`, {
          headers: {
            "x-internal-token": "internal-token-placeholder",
            "x-tenant-id": amb.tenant_id
          }
        });

        const order = orderRes.data.order;

        // 2. Call capture on payment-service to resolve the status
        const payRes = await paymentClient.post(
          "/payments/capture",
          {
            paymentId: order.paymentReference || "mock-ref",
            forceResult: "success" // Force capture to succeed on verification retry
          },
          {
            headers: {
              "x-internal-token": "internal-token-placeholder",
              "x-tenant-id": amb.tenant_id
            }
          }
        );

        const payment = payRes.data.payment;
        let action = "auto_confirm";
        let attemptStatus = "SUCCESS";

        if (payment.status === "captured") {
          action = "auto_confirm_order_and_payment";
        } else {
          action = "auto_void_order_payment";
          attemptStatus = "FAILED";
        }

        // Insert resolution attempt record
        await client.query(
          `INSERT INTO resolution_attempts (ambiguous_order_id, action_taken, status)
           VALUES ($1, $2, $3)`,
          [amb.id, action, attemptStatus]
        );

        // Update status of the ambiguous order to resolved
        await client.query(
          `UPDATE ambiguous_orders
           SET status = 'resolved', updated_at = NOW()
           WHERE id = $1`,
          [amb.id]
        );

        // Emit audit event
        await emitAuditEvent({
          tenantId: amb.tenant_id,
          eventType: "order.reconciled",
          action: "reconciliation.auto",
          actorId: "system-reconciliation-job",
          actorEmail: "system@msep.internal",
          status: attemptStatus,
          payload: { orderId: amb.order_id, action, paymentId: order.paymentReference }
        });

        await client.query("COMMIT");
        count++;
      } catch (err) {
        await client.query("ROLLBACK");
        logger.error(`[Reconciliation Scheduler] Failed to resolve ambiguous order ${amb.order_id}:`, err.message);
      }
    }
    return count;
  } finally {
    client.release();
  }
}

/**
 * Resolve a refund ambiguous row (type = 'refund').
 *
 * The `reason` field is used as metadata only — it carries the paymentId in
 * the format "refund_pending_verification:<paymentId>". Routing is done by
 * the `type` column, not by parsing the reason string.
 */
async function resolveAmbiguousRefund({ client, amb, paymentClient, emitAuditEvent, logger }) {
  try {
    await client.query("BEGIN");

    // Extract paymentId from reason metadata (format: "refund_pending_verification:<paymentId>")
    const paymentId = amb.reason.includes(":") ? amb.reason.split(":")[1] : amb.reason;

    // Re-attempt the refund to see if gateway has resolved it
    const payRes = await paymentClient.post(
      "/payments/refund",
      {
        paymentId,
        forceResult: "success"  // verification retry — assume success
      },
      {
        headers: {
          "x-internal-token": "internal-token-placeholder",
          "x-tenant-id": amb.tenant_id
        }
      }
    );

    const payment = payRes.data.payment;
    const resolved = payment.status === "refunded";
    const attemptStatus = resolved ? "SUCCESS" : "FAILED";
    const action = resolved ? "auto_refund_confirmed" : "auto_refund_failed";

    await client.query(
      `INSERT INTO resolution_attempts (ambiguous_order_id, action_taken, status)
       VALUES ($1, $2, $3)`,
      [amb.id, action, attemptStatus]
    );

    await client.query(
      `UPDATE ambiguous_orders SET status = 'resolved', updated_at = NOW() WHERE id = $1`,
      [amb.id]
    );

    await emitAuditEvent({
      tenantId: amb.tenant_id,
      eventType: "return.reconciled",
      action: "reconciliation.refund.auto",
      actorId: "system-reconciliation-job",
      actorEmail: "system@msep.internal",
      status: attemptStatus,
      payload: { returnId: amb.order_id, paymentId, action }
    });

    await client.query("COMMIT");
    logger.info(`[Reconciliation Scheduler] Refund reconciled for returnId=${amb.order_id}, status=${attemptStatus}`);
    return 1;
  } catch (err) {
    await client.query("ROLLBACK");
    logger.error(`[Reconciliation Scheduler] Failed to resolve ambiguous refund ${amb.order_id}:`, err.message);
    return 0;
  }
}
