export class OrderSagaOrchestrator {
  constructor({ orderId, userId, tenantId, cart, paymentMethod, forcePaymentResult, clients }) {
    this.orderId = orderId;
    this.userId = userId;
    this.tenantId = tenantId;
    this.cart = cart;
    this.paymentMethod = paymentMethod;
    this.forcePaymentResult = forcePaymentResult;
    
    this.couponClient = clients.couponClient;
    this.inventoryClient = clients.inventoryClient;
    this.walletClient = clients.walletClient;
    this.loyaltyClient = clients.loyaltyClient;
    this.paymentClient = clients.paymentClient;

    // Saga State
    this.state = "pending"; // pending, coupon_reserved, inventory_reserved, hold_created, completed, failed
    this.couponReservationId = null;
    this.inventoryReservationId = null;
    this.walletHoldId = null;
    this.loyaltyHoldId = null;
    this.paymentId = null;
  }

  async execute() {
    const startTime = Date.now();
    const aggregateTimeoutMs = 20000;

    const checkTimeout = () => {
      if (Date.now() - startTime > aggregateTimeoutMs) {
        throw new Error("Saga aggregate execution timeout");
      }
    };

    const internalHeaders = {
      "x-internal-token": "internal-token-placeholder",
      "x-tenant-id": this.tenantId
    };

    try {
      // 1. Coupon Reservation
      checkTimeout();
      if (this.cart.couponCode) {
        const expiresAt = new Date(Date.now() + 500000).toISOString();
        const res = await this.couponClient.post(
          "/coupons/internal/coupons/reserve",
          { code: this.cart.couponCode, userId: this.userId, expiresAt },
          { headers: internalHeaders, timeout: 5000 }
        );
        this.couponReservationId = res.data.reservationId;
        this.state = "coupon_reserved";
      }

      // 2. Inventory Reservation
      checkTimeout();
      const expiresAt = new Date(Date.now() + 500000).toISOString();
      const resInv = await this.inventoryClient.post(
        "/inventory/internal/inventory/reserve",
        {
          items: this.cart.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity
          })),
          expiresAt
        },
        { headers: internalHeaders, timeout: 5000 }
      );
      this.inventoryReservationId = resInv.data.reservationId;
      this.state = "inventory_reserved";

      // 3. Wallet / Loyalty Hold
      checkTimeout();
      const holdExpiresAt = new Date(Date.now() + 500000).toISOString();
      if (this.paymentMethod === "wallet") {
        const resWallet = await this.walletClient.post(
          "/wallets/internal/wallets/hold",
          {
            userId: this.userId,
            amount: this.cart.totalAmount,
            reference: this.orderId,
            expiresAt: holdExpiresAt
          },
          { headers: internalHeaders, timeout: 5000 }
        );
        this.walletHoldId = resWallet.data.holdId;
      } else if (this.paymentMethod === "loyalty") {
        const resLoyalty = await this.loyaltyClient.post(
          "/loyalty/internal/loyalty/hold",
          {
            userId: this.userId,
            points: Math.floor(this.cart.totalAmount),
            reference: this.orderId,
            expiresAt: holdExpiresAt
          },
          { headers: internalHeaders, timeout: 5000 }
        );
        this.loyaltyHoldId = resLoyalty.data.holdId;
      }
      this.state = "hold_created";

      // 4. Payment Authorization and Capture
      checkTimeout();
      const resPay = await this.paymentClient.post(
        "/payments/authorize",
        {
          orderId: this.orderId,
          userId: this.userId,
          amount: this.cart.totalAmount,
          currency: this.cart.currency || "USD",
          paymentMethod: this.paymentMethod,
          forceResult: this.forcePaymentResult
        },
        { headers: internalHeaders, timeout: 5000 }
      );

      this.paymentId = resPay.data.payment.paymentId;
      if (resPay.data.payment.status !== "approved") {
        throw new Error("Payment authorization declined");
      }

      // Capture Payment
      const resCapture = await this.paymentClient.post(
        "/payments/capture",
        {
          paymentId: this.paymentId,
          forceResult: this.forcePaymentResult
        },
        { headers: internalHeaders, timeout: 5000 }
      );

      if (resCapture.data.payment.status === "pending_verification") {
        this.state = "completed";
        return { status: "pending_verification", paymentId: this.paymentId };
      } else if (resCapture.data.payment.status !== "captured") {
        throw new Error("Payment capture failed");
      }

      // 5. Confirm reservations
      if (this.couponReservationId) {
        await this.couponClient.post("/coupons/internal/coupons/apply", {
          reservationId: this.couponReservationId,
          orderId: this.orderId
        }, { headers: internalHeaders });
      }

      await this.inventoryClient.post("/inventory/internal/inventory/confirm", {
        reservationId: this.inventoryReservationId
      }, { headers: internalHeaders });

      if (this.walletHoldId) {
        await this.walletClient.post("/wallets/internal/wallets/debit", {
          holdId: this.walletHoldId
        }, { headers: internalHeaders });
      } else if (this.loyaltyHoldId) {
        await this.loyaltyClient.post("/loyalty/internal/loyalty/redeem", {
          holdId: this.loyaltyHoldId
        }, { headers: internalHeaders });
      }

      this.state = "completed";
      return { status: "confirmed", paymentId: this.paymentId };
    } catch (error) {
      console.error(`[Saga error] Initiating compensation due to: ${error.message}`);
      await this.compensate();
      this.state = "failed";
      return { status: "failed", error: error.message };
    }
  }

  async compensate() {
    const internalHeaders = {
      "x-internal-token": "internal-token-placeholder",
      "x-tenant-id": this.tenantId
    };

    if (this.walletHoldId) {
      try {
        await this.walletClient.post("/wallets/internal/wallets/release", { holdId: this.walletHoldId }, { headers: internalHeaders });
      } catch (err) {
        console.error("Compensation failed to release wallet hold:", err.message);
      }
    }
    if (this.loyaltyHoldId) {
      try {
        await this.loyaltyClient.post("/loyalty/internal/loyalty/release", { holdId: this.loyaltyHoldId }, { headers: internalHeaders });
      } catch (err) {
        console.error("Compensation failed to release loyalty hold:", err.message);
      }
    }

    if (this.inventoryReservationId) {
      try {
        await this.inventoryClient.post("/inventory/internal/inventory/release", { reservationId: this.inventoryReservationId }, { headers: internalHeaders });
      } catch (err) {
        console.error("Compensation failed to release inventory reservation:", err.message);
      }
    }

    if (this.couponReservationId) {
      try {
        await this.couponClient.post("/coupons/internal/coupons/release", { reservationId: this.couponReservationId }, { headers: internalHeaders });
      } catch (err) {
        console.error("Compensation failed to release coupon reservation:", err.message);
      }
    }
  }
}
