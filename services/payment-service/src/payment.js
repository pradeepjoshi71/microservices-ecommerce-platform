import { randomUUID } from "node:crypto";

export function authorizePayment({
  amount,
  currency = "INR",
  paymentMethod,
  forceResult
}) {
  let status = "approved";
  let reason = null;

  if (forceResult === "failure") {
    status = "declined";
    reason = "Forced failure scenario for smoke or chaos testing.";
  } else if (paymentMethod === "declined" || amount > 100000) {
    status = "declined";
    reason = "Mock risk engine rejected the authorization request.";
  }

  return {
    paymentId: randomUUID(),
    gateway: "mockpay",
    status,
    amount,
    currency,
    paymentMethod,
    reason,
    authorizedAt: new Date().toISOString()
  };
}
