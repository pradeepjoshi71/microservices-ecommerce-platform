/**
 * @interface PaymentProviderAdapter
 *
 * Defines the standard adapter interface for payment providers (ADR-026).
 */
export class PaymentProviderAdapter {
  /**
   * Authorizes a payment request.
   *
   * @param {object} params
   * @param {number} params.amount
   * @param {string} params.currency
   * @param {string} params.paymentMethod
   * @param {string} [params.idempotencyKey]
   * @returns {Promise<{ paymentId: string, status: 'approved'|'declined', gateway: string, reason?: string }>}
   */
  async authorize(params) {
    throw new Error("Method 'authorize()' must be implemented.");
  }

  /**
   * Captures a previously authorized payment.
   *
   * @param {string} paymentId
   * @param {object} [params]
   * @param {string} [params.idempotencyKey]
   * @returns {Promise<{ status: 'captured'|'failed', gateway: string }>}
   */
  async capture(paymentId, params) {
    throw new Error("Method 'capture()' must be implemented.");
  }

  /**
   * Voids a payment authorization.
   *
   * @param {string} paymentId
   * @param {object} [params]
   * @param {string} [params.idempotencyKey]
   * @returns {Promise<{ status: 'voided'|'failed', gateway: string }>}
   */
  async void(paymentId, params) {
    throw new Error("Method 'void()' must be implemented.");
  }

  /**
   * Refunds a payment.
   *
   * @param {string} paymentId
   * @param {object} [params]
   * @param {string} [params.idempotencyKey]
   * @returns {Promise<{ status: 'refunded'|'failed', gateway: string }>}
   */
  async refund(paymentId, params) {
    throw new Error("Method 'refund()' must be implemented.");
  }
}
