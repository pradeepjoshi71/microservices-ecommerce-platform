import test from "node:test";
import assert from "node:assert/strict";
import { MockPaymentProvider } from "./providers/mock.js";

test("MockPaymentProvider approves supported requests", async () => {
  const provider = new MockPaymentProvider();
  const response = await provider.authorize({
    amount: 4999,
    paymentMethod: "upi"
  });

  assert.equal(response.status, "approved");
});

test("MockPaymentProvider declines forced failures", async () => {
  const provider = new MockPaymentProvider();
  const response = await provider.authorize({
    amount: 4999,
    paymentMethod: "upi",
    forceResult: "failure"
  });

  assert.equal(response.status, "declined");
});

test("MockPaymentProvider is idempotent for same idempotencyKey", async () => {
  const provider = new MockPaymentProvider();
  const params = {
    amount: 4999,
    paymentMethod: "upi",
    idempotencyKey: "test-idempotency-key"
  };

  const response1 = await provider.authorize(params);
  const response2 = await provider.authorize(params);

  assert.deepEqual(response1, response2);
  assert.equal(response1.paymentId, response2.paymentId);
});

test("MockPaymentProvider capture handles success and ambiguous paths", async () => {
  const provider = new MockPaymentProvider();
  
  const successRes = await provider.capture("payment-1");
  assert.equal(successRes.status, "captured");

  const ambiguousRes = await provider.capture("payment-2", { forceResult: "ambiguous" });
  assert.equal(ambiguousRes.status, "pending_verification");
});

test("MockPaymentProvider void handles success and failure", async () => {
  const provider = new MockPaymentProvider();

  const successRes = await provider.void("payment-1");
  assert.equal(successRes.status, "voided");

  const failureRes = await provider.void("payment-2", { forceResult: "failure" });
  assert.equal(failureRes.status, "failed");
});
