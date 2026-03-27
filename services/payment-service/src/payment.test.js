import test from "node:test";
import assert from "node:assert/strict";
import { authorizePayment } from "./payment.js";

test("authorizePayment approves supported requests", () => {
  const response = authorizePayment({
    amount: 4999,
    paymentMethod: "upi"
  });

  assert.equal(response.status, "approved");
});

test("authorizePayment declines forced failures", () => {
  const response = authorizePayment({
    amount: 4999,
    paymentMethod: "upi",
    forceResult: "failure"
  });

  assert.equal(response.status, "declined");
});
