import { randomUUID } from "node:crypto";
import { PaymentProviderAdapter } from "./adapter.js";

export class MockPaymentProvider extends PaymentProviderAdapter {
  constructor() {
    super();
    this.txStore = new Map();
  }

  async authorize({ amount, currency = "INR", paymentMethod, forceResult, idempotencyKey }) {
    if (idempotencyKey && this.txStore.has(idempotencyKey)) {
      return this.txStore.get(idempotencyKey);
    }

    let status = "approved";
    let reason = null;

    if (forceResult === "failure" || forceResult === "decline") {
      status = "declined";
      reason = "Forced failure scenario for smoke or chaos testing.";
    } else if (paymentMethod === "declined" || amount > 100000) {
      status = "declined";
      reason = "Mock risk engine rejected the authorization request.";
    }

    const response = {
      paymentId: randomUUID(),
      gateway: "mockpay",
      status,
      amount,
      currency,
      paymentMethod,
      reason,
      authorizedAt: new Date().toISOString()
    };

    if (idempotencyKey) {
      this.txStore.set(idempotencyKey, response);
    }

    return response;
  }

  async capture(paymentId, { idempotencyKey, forceResult } = {}) {
    if (idempotencyKey && this.txStore.has(idempotencyKey)) {
      return this.txStore.get(idempotencyKey);
    }

    let status = "captured";
    if (forceResult === "timeout" || forceResult === "ambiguous") {
      status = "pending_verification";
    } else if (forceResult === "failure") {
      status = "failed";
    }

    const response = {
      paymentId,
      status,
      gateway: "mockpay",
      capturedAt: new Date().toISOString()
    };

    if (idempotencyKey) {
      this.txStore.set(idempotencyKey, response);
    }

    return response;
  }

  async void(paymentId, { idempotencyKey, forceResult } = {}) {
    if (idempotencyKey && this.txStore.has(idempotencyKey)) {
      return this.txStore.get(idempotencyKey);
    }

    let status = "voided";
    if (forceResult === "failure") {
      status = "failed";
    }

    const response = {
      paymentId,
      status,
      gateway: "mockpay",
      voidedAt: new Date().toISOString()
    };

    if (idempotencyKey) {
      this.txStore.set(idempotencyKey, response);
    }

    return response;
  }

  async refund(paymentId, { idempotencyKey, forceResult } = {}) {
    if (idempotencyKey && this.txStore.has(idempotencyKey)) {
      return this.txStore.get(idempotencyKey);
    }

    let status = "refunded";
    if (forceResult === "ambiguous" || forceResult === "timeout") {
      status = "pending_verification";
    } else if (forceResult === "failure") {
      status = "failed";
    }

    const response = {
      paymentId,
      status,
      gateway: "mockpay",
      refundedAt: new Date().toISOString()
    };

    if (idempotencyKey) {
      this.txStore.set(idempotencyKey, response);
    }

    return response;
  }
}
