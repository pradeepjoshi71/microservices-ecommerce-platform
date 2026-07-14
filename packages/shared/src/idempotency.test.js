import test from "node:test";
import assert from "node:assert/strict";
import { checkIdempotency, setIdempotency } from "./idempotency.js";

// ─── Mock Redis ──────────────────────────────────────────────────────────────

function makeRedis() {
  const store = new Map();
  return {
    _store: store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async set(key, value, options = {}) {
      store.set(key, value);
      if (options.EX) {
        setTimeout(() => store.delete(key), options.EX * 1000).unref?.();
      }
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("checkIdempotency returns exists=false for unknown key", async () => {
  const redis = makeRedis();
  const result = await checkIdempotency(redis, "wallet-service", "key-abc");
  assert.equal(result.exists, false);
  assert.equal(result.response, null);
});

test("setIdempotency then checkIdempotency returns the stored response", async () => {
  const redis = makeRedis();
  const response = { balance: 500, currency: "INR" };

  await setIdempotency(redis, "wallet-service", "key-abc", response);

  const result = await checkIdempotency(redis, "wallet-service", "key-abc");
  assert.equal(result.exists, true);
  assert.deepEqual(result.response, response);
});

test("duplicate request with same key returns cached response (no reprocessing)", async () => {
  const redis = makeRedis();
  let processCount = 0;

  async function processRequest(key) {
    const { exists, response } = await checkIdempotency(redis, "svc", key);
    if (exists) return response;

    processCount++;
    const result = { processed: true, count: processCount };
    await setIdempotency(redis, "svc", key, result);
    return result;
  }

  const r1 = await processRequest("idem-key-1");
  const r2 = await processRequest("idem-key-1"); // duplicate

  assert.equal(processCount, 1, "Business logic must only execute once");
  assert.deepEqual(r1, r2, "Both calls must return the same response");
});

test("different idempotency keys are processed independently", async () => {
  const redis = makeRedis();
  let processCount = 0;

  async function processRequest(key) {
    const { exists, response } = await checkIdempotency(redis, "svc", key);
    if (exists) return response;
    processCount++;
    const result = { count: processCount };
    await setIdempotency(redis, "svc", key, result);
    return result;
  }

  const r1 = await processRequest("key-A");
  const r2 = await processRequest("key-B");

  assert.equal(processCount, 2);
  assert.notDeepEqual(r1, r2);
});

test("Redis key is namespaced by serviceName (no cross-service collision)", async () => {
  const redis = makeRedis();
  const response1 = { service: "wallet" };
  const response2 = { service: "coupon" };

  await setIdempotency(redis, "wallet-service", "shared-key", response1);
  await setIdempotency(redis, "coupon-service", "shared-key", response2);

  const { response: r1 } = await checkIdempotency(redis, "wallet-service", "shared-key");
  const { response: r2 } = await checkIdempotency(redis, "coupon-service", "shared-key");

  assert.equal(r1.service, "wallet", "wallet-service should return its own response");
  assert.equal(r2.service, "coupon", "coupon-service should return its own response");
});

test("malformed JSON in Redis returns exists=false (graceful corruption handling)", async () => {
  const redis = makeRedis();
  await redis.set("idempotency:svc:bad-key", "not-valid-json");

  const result = await checkIdempotency(redis, "svc", "bad-key");
  assert.equal(result.exists, false);
  assert.equal(result.response, null);
});
