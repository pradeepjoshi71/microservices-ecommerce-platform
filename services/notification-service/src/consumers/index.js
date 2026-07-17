export function getEventData(payload) {
  if (payload && payload.specversion && payload.data !== undefined) {
    return payload.data;
  }
  return payload;
}

export function handleNotificationMessage(payload, routingKey, recentNotifications, logger) {
  const data = getEventData(payload);
  logger.info({ event: "notification.message.received", routingKey, orderId: data.orderId });

  recentNotifications.unshift({
    routingKey,
    payload: data,
    deliveredAt: new Date().toISOString(),
    channel: "email+sms"
  });

  if (recentNotifications.length > 20) {
    recentNotifications.pop();
  }
}
