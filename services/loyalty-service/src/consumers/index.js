export function getEventData(payload) {
  if (payload && payload.specversion && payload.data !== undefined) {
    return payload.data;
  }
  return payload;
}

export function handleLoyaltyAccrualMessage(payload, headers, accruePointsFn, logger) {
  const data = getEventData(payload);
  const tenantId = data.tenantId || payload.tenantId || headers?.["x-tenant-id"] || "00000000-0000-0000-0000-000000000000";
  logger.info({ event: "loyalty.order_paid.received", orderId: data.orderId });
  return accruePointsFn({
    userId: data.userId,
    totalAmount: data.totalAmount,
    tenantId,
    orderId: data.orderId
  });
}
