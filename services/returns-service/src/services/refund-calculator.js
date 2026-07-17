/**
 * Refund amount calculator.
 *
 * Fetches the OrderSellerGroup total from order-service and returns
 * the refund amount for the return request. For the MVP the full
 * OrderSellerGroup total is refunded.
 *
 * @param {object} opts
 * @param {object} opts.orderClient   - axios-style service client for order-service
 * @param {string} opts.orderId       - the order UUID
 * @param {string} opts.tenantId      - tenant context
 * @param {string} opts.internalToken - x-internal-token value
 * @returns {Promise<{ refundAmount: number, currency: string, paymentReference: string }>}
 */
export async function calculateRefundAmount({ orderClient, orderId, tenantId, internalToken }) {
  const response = await orderClient.get(
    `/orders/internal/orders/${orderId}`,
    {
      headers: {
        "x-internal-token": internalToken,
        "x-tenant-id": tenantId
      }
    }
  );

  const order = response.data.order;

  if (!order) {
    throw new Error(`Order not found: ${orderId}`);
  }

  // MVP: full order total is refunded.
  // Phase 4 can introduce partial / per-seller-group refund.
  const refundAmount = Number(order.totalAmount);
  const currency = order.currency || "INR";
  const paymentReference = order.paymentReference || null;

  if (refundAmount <= 0) {
    throw new Error(`Refund amount is invalid (${refundAmount}) for order ${orderId}`);
  }

  return { refundAmount, currency, paymentReference };
}
