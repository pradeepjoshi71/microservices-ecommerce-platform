import test from "node:test";
import assert from "node:assert/strict";
import { createAiRateLimiter } from "./middleware/rate-limit.js";

// Helper mock Redis client
function makeMockRedis() {
  const store = {};

  return {
    _store: store,
    async incr(key) {
      if (store[key] === undefined) {
        store[key] = 0;
      }
      store[key] += 1;
      return store[key];
    },
    async expire(key, ttl) {
      // no-op in mock
    }
  };
}

const mockLogger = {
  info: () => {},
  warn: () => {},
  error: () => {}
};

// ─── Tests ───────────────────────────────────────────────────────────────────

test("AI Rate Limiter — uses the isolated 'rate-limit:ai' namespace", async () => {
  const redis = makeMockRedis();
  const rateLimiter = createAiRateLimiter({
    redis,
    limit: 3,
    logger: mockLogger
  });

  const req = {
    headers: {
      "x-tenant-id": "t1",
      "x-seller-id": "s1"
    },
    user: {
      sub: "cust-123"
    },
    ip: "127.0.0.1"
  };

  let nextCalled = false;
  const res = {
    status() { return this; },
    json() {}
  };

  await rateLimiter(req, res, () => {
    nextCalled = true;
  });

  assert.ok(nextCalled);

  // Verify the key structure
  const keys = Object.keys(redis._store);
  assert.equal(keys.length, 1);
  assert.ok(keys[0].startsWith("rate-limit:ai:"), `Expected key to start with rate-limit:ai:, got: ${keys[0]}`);
  assert.ok(keys[0].includes("t1:s1:cust-123"), `Expected key to contain scope metadata, got: ${keys[0]}`);
});

test("AI Rate Limiter — permits requests up to the threshold, then returns 429", async () => {
  const redis = makeMockRedis();
  const rateLimiter = createAiRateLimiter({
    redis,
    limit: 2,
    logger: mockLogger
  });

  const req = {
    headers: {},
    user: { sub: "cust-456" }
  };

  let statusCode = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
    }
  };

  // First request: Allowed
  let nextCount = 0;
  await rateLimiter(req, res, () => nextCount++);
  assert.equal(nextCount, 1);
  assert.equal(statusCode, null);

  // Second request: Allowed
  await rateLimiter(req, res, () => nextCount++);
  assert.equal(nextCount, 2);
  assert.equal(statusCode, null);

  // Third request: Blocked with 429
  await rateLimiter(req, res, () => nextCount++);
  assert.equal(nextCount, 2); // next not called
  assert.equal(statusCode, 429);
  assert.equal(res.body.error.message, "AI rate limit exceeded. Try again shortly.");
});

test("AI Rate Limiter — cost isolation: AI rate-limiting keys do not affect commerce keys", async () => {
  const redis = makeMockRedis();

  const aiLimiter = createAiRateLimiter({ redis, limit: 1, logger: mockLogger });

  const aiReq = { headers: {}, user: { sub: "cust-789" }, ip: "127.0.0.1" };
  const commerceKey = `rate-limit:cust-789:${new Date().toISOString().slice(0, 16)}`;

  let statusCode = null;
  const res = {
    status(code) { statusCode = code; return this; },
    json() {}
  };

  // Trigger AI limit
  let nextCount = 0;
  await aiLimiter(aiReq, res, () => nextCount++); // Allowed
  await aiLimiter(aiReq, res, () => nextCount++); // Blocked (429)

  assert.equal(statusCode, 429);

  // Verify that the commerce key in Redis is untouched / non-existent
  assert.equal(redis._store[commerceKey], undefined, "Commerce key should not be incremented by AI limits");

  const keys = Object.keys(redis._store);
  const aiKey = keys.find(k => k.startsWith("rate-limit:ai:"));
  assert.ok(aiKey, "AI key must exist");
  assert.equal(redis._store[aiKey], 2, "AI key should be incremented to 2");
});
