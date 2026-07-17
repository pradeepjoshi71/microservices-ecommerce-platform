import { OrderSagaOrchestrator } from "../services/saga/order-saga.js";

export async function runSagaRecoverySweep(pool, clients, logger) {
  const client = await pool.connect();
  try {
    // Find orders stuck in 'pending' status for more than 30 seconds
    const stuckOrders = await client.query(
      `SELECT id, user_id, status, total_amount, currency, tenant_id, created_at
       FROM orders
       WHERE status = 'pending' AND created_at < NOW() - INTERVAL '30 seconds'`
    );

    if (stuckOrders.rowCount === 0) {
      return 0;
    }

    logger.info(`[Saga Recovery] Found ${stuckOrders.rowCount} stuck pending orders. Compensating...`);

    let count = 0;
    for (const order of stuckOrders.rows) {
      try {
        await client.query("BEGIN");

        // We assume worst case (resources were reserved but not confirmed)
        // Simulate an orchestrator with dummy cart values to trigger compensations
        const orchestrator = new OrderSagaOrchestrator({
          orderId: order.id,
          userId: order.user_id,
          tenantId: order.tenant_id,
          cart: {
            items: [],
            totalAmount: Number(order.total_amount),
            currency: order.currency
          },
          paymentMethod: "wallet", // compensate both wallet & loyalty holds safely
          forcePaymentResult: null,
          clients
        });

        // Artificially attach potential reservation IDs if they exist.
        // For recovery, since IDs might not be stored in order table yet, we can check active holds/reservations
        // by order reference or we can trigger release actions directly (the services handle missing release gracefully!)
        orchestrator.walletHoldId = order.id; 
        orchestrator.loyaltyHoldId = order.id;
        orchestrator.inventoryReservationId = order.id;
        orchestrator.couponReservationId = order.id;

        await orchestrator.compensate();

        // Mark order as failed
        await client.query(
          `UPDATE orders
           SET status = 'failed', updated_at = NOW()
           WHERE id = $1`,
          [order.id]
        );

        await client.query("COMMIT");
        count++;
      } catch (err) {
        await client.query("ROLLBACK");
        logger.error(`[Saga Recovery] Failed to compensate stuck order ${order.id}:`, err.message);
      }
    }
    return count;
  } finally {
    client.release();
  }
}
