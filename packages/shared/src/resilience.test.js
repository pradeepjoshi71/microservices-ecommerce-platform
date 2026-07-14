import test from "node:test";
import assert from "node:assert/strict";
import { createCircuitBreaker, CircuitState, CircuitOpenError } from "./resilience.js";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeFailingFn(times = Infinity) {
  let count = 0;
  return async () => {
    count++;
    if (count <= times) throw new Error(`Simulated failure #${count}`);
    return "success";
  };
}

function makeSuccessFn() {
  return async () => "success";
}

// ─── State Machine Tests ─────────────────────────────────────────────────────

test("Circuit starts in CLOSED state", () => {
  const breaker = createCircuitBreaker({ name: "test" });
  assert.equal(breaker.getState(), CircuitState.CLOSED);
});

test("Circuit stays CLOSED on success calls", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 3 });
  await breaker.execute(makeSuccessFn());
  await breaker.execute(makeSuccessFn());
  assert.equal(breaker.getState(), CircuitState.CLOSED);
});

test("Circuit trips to OPEN after failureThreshold consecutive failures", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 3 });
  const fail = makeFailingFn(Infinity);

  for (let i = 0; i < 3; i++) {
    try { await breaker.execute(fail); } catch { /* expected */ }
  }

  assert.equal(breaker.getState(), CircuitState.OPEN);
});

test("OPEN circuit throws CircuitOpenError immediately (no fn invocation)", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 2 });
  const fail = makeFailingFn(Infinity);

  for (let i = 0; i < 2; i++) {
    try { await breaker.execute(fail); } catch { /* expected */ }
  }

  let fnInvoked = false;
  try {
    await breaker.execute(async () => { fnInvoked = true; return "x"; });
    assert.fail("Should have thrown CircuitOpenError");
  } catch (err) {
    assert.ok(err instanceof CircuitOpenError, `Expected CircuitOpenError, got ${err.constructor.name}`);
    assert.equal(fnInvoked, false, "Underlying fn must NOT be invoked when circuit is OPEN");
  }
});

test("CircuitOpenError has correct name and code", () => {
  const err = new CircuitOpenError("my-service");
  assert.equal(err.name, "CircuitOpenError");
  assert.equal(err.code, "CIRCUIT_OPEN");
  assert.ok(err.message.includes("my-service"));
});

test("OPEN circuit transitions to HALF_OPEN after recoveryMs", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 2, recoveryMs: 50 });
  const fail = makeFailingFn(Infinity);

  for (let i = 0; i < 2; i++) {
    try { await breaker.execute(fail); } catch { /* expected */ }
  }

  assert.equal(breaker.getState(), CircuitState.OPEN);
  await new Promise(r => setTimeout(r, 60));
  assert.equal(breaker.getState(), CircuitState.HALF_OPEN);
});

test("Successful probe in HALF_OPEN resets to CLOSED", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 2, recoveryMs: 50 });
  const fail = makeFailingFn(Infinity);

  for (let i = 0; i < 2; i++) {
    try { await breaker.execute(fail); } catch { /* expected */ }
  }

  await new Promise(r => setTimeout(r, 60)); // wait for HALF_OPEN
  assert.equal(breaker.getState(), CircuitState.HALF_OPEN);

  const result = await breaker.execute(makeSuccessFn());
  assert.equal(result, "success");
  assert.equal(breaker.getState(), CircuitState.CLOSED);
});

test("Failed probe in HALF_OPEN returns to OPEN", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 2, recoveryMs: 50 });
  const fail = makeFailingFn(Infinity);

  for (let i = 0; i < 2; i++) {
    try { await breaker.execute(fail); } catch { /* expected */ }
  }

  await new Promise(r => setTimeout(r, 60)); // wait for HALF_OPEN
  try { await breaker.execute(fail); } catch { /* expected */ }

  assert.equal(breaker.getState(), CircuitState.OPEN);
});

test("Failure count resets to zero on success", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 5 });
  const fail = makeFailingFn(2); // fails first 2 calls, then succeeds

  try { await breaker.execute(fail); } catch { /* expected */ }
  try { await breaker.execute(fail); } catch { /* expected */ }

  // Should succeed and reset failure count
  await breaker.execute(fail);
  assert.equal(breaker.getState(), CircuitState.CLOSED, "Circuit should remain CLOSED after success");

  // Another 2 failures (total failure count is back to 0 so needs 5 to trip)
  try { await breaker.execute(makeFailingFn(Infinity)); } catch { /* expected */ }
  assert.equal(breaker.getState(), CircuitState.CLOSED, "One failure should not trip circuit after reset");
});

test("reset() manually closes the circuit", async () => {
  const breaker = createCircuitBreaker({ name: "test", failureThreshold: 2 });
  const fail = makeFailingFn(Infinity);

  for (let i = 0; i < 2; i++) {
    try { await breaker.execute(fail); } catch { /* expected */ }
  }

  assert.equal(breaker.getState(), CircuitState.OPEN);
  breaker.reset();
  assert.equal(breaker.getState(), CircuitState.CLOSED);
});
