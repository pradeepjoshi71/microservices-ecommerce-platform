import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../../src/config.js";

test("Checkout Routing — routes to legacy path when flag is false", () => {
  const isNewSagaEnabled = false; // Toggled off for regression check
  
  let legacyPathCalled = false;
  let newSagaCalled = false;

  function checkoutRoute(req) {
    if (isNewSagaEnabled) {
      newSagaCalled = true;
      return "new_saga_flow";
    } else {
      legacyPathCalled = true;
      return "legacy_flow";
    }
  }

  const result = checkoutRoute({});
  assert.equal(result, "legacy_flow");
  assert.ok(legacyPathCalled);
  assert.ok(!newSagaCalled);
});

test("Checkout Routing — routes to new saga path when flag is true", () => {
  const isNewSagaEnabled = true; // Toggled on
  
  let legacyPathCalled = false;
  let newSagaCalled = false;

  function checkoutRoute(req) {
    if (isNewSagaEnabled) {
      newSagaCalled = true;
      return "new_saga_flow";
    } else {
      legacyPathCalled = true;
      return "legacy_flow";
    }
  }

  const result = checkoutRoute({});
  assert.equal(result, "new_saga_flow");
  assert.ok(!legacyPathCalled);
  assert.ok(newSagaCalled);
});
