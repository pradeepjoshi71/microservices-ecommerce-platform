import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import * as jose from "jose";
import { authenticateRequest, setRedisClientForTesting, closeRedisConnection } from "./middleware/auth.js";
import { clearCache } from "./lib/jwks-client.js";

// Mock Express req, res, next
function mockRequestResponse(token) {
  const req = {
    headers: token ? { authorization: `Bearer ${token}` } : {}
  };
  let statusCode = 200;
  let jsonResponse = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      jsonResponse = body;
      return this;
    }
  };
  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };
  
  return {
    req,
    res,
    next,
    getStatus: () => statusCode,
    getResponse: () => jsonResponse,
    isNextCalled: () => nextCalled
  };
}

test("Edge Service JWT Authentication & Revocation Middleware", async (t) => {
  // Generate keypair for tests
  const keyId = "test-kid-1";
  const { publicKey: pubKeyPem, privateKey: privKeyPem } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });

  const privateKey = await jose.importPKCS8(privKeyPem, "RS256");
  const pubKeyObj = await jose.importSPKI(pubKeyPem, "RS256");
  const jwk = await jose.exportJWK(pubKeyObj);
  const testJwk1 = { ...jwk, kid: keyId, alg: "RS256", use: "sig" };

  let jwksMockKeys = [testJwk1];
  let fetchUrlsCalled = [];
  let httpRevocationStatus = false;
  let fetchShouldFail = false;

  // Mock global fetch
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetchUrlsCalled.push(url);
    if (fetchShouldFail) {
      return {
        ok: false,
        status: 500,
        statusText: "Internal Error"
      };
    }
    if (url.includes("/.well-known/jwks.json")) {
      return {
        ok: true,
        async json() {
          return { keys: jwksMockKeys };
        }
      };
    }
    if (url.includes("/internal/tokens/") && url.includes("/revoked")) {
      return {
        ok: true,
        async json() {
          return { revoked: httpRevocationStatus };
        }
      };
    }
    return {
      ok: false,
      status: 404
    };
  };

  t.after(async () => {
    globalThis.fetch = originalFetch;
    await closeRedisConnection();
  });

  await t.test("Valid non-revoked RS256 token passes verification", async () => {
    clearCache();
    fetchUrlsCalled = [];
    fetchShouldFail = false;
    httpRevocationStatus = false;

    // Mock Redis client returning null (not revoked)
    const mockRedis = {
      get: async (key) => null
    };
    setRedisClientForTesting(mockRedis);

    const payload = { sub: "user-123", email: "user@example.com", role: "customer", jti: "token-jti-123" };
    const token = await new jose.SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: keyId })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);

    const { req, res, next, getStatus, isNextCalled } = mockRequestResponse(token);

    await authenticateRequest(req, res, next);

    assert.ok(isNextCalled(), "Verification of non-revoked token should succeed");
    assert.equal(getStatus(), 200);
    assert.equal(req.user.sub, "user-123");
  });

  await t.test("Revoked token (via Redis) is rejected (401)", async () => {
    clearCache();
    fetchUrlsCalled = [];

    // Mock Redis client returning "true" (revoked)
    const mockRedis = {
      get: async (key) => "true"
    };
    setRedisClientForTesting(mockRedis);

    const payload = { sub: "user-123", email: "user@example.com", role: "customer", jti: "revoked-jti-456" };
    const token = await new jose.SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: keyId })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);

    const { req, res, next, getStatus, getResponse, isNextCalled } = mockRequestResponse(token);

    await authenticateRequest(req, res, next);

    assert.ok(!isNextCalled(), "Verification of revoked token must fail");
    assert.equal(getStatus(), 401);
    assert.equal(getResponse().error.message, "Invalid or expired token");
  });

  await t.test("Cache miss fallback to HTTP check: Revoked (returns 401)", async () => {
    clearCache();
    fetchUrlsCalled = [];
    fetchShouldFail = false;
    httpRevocationStatus = true; // DB indicates token is revoked

    // Mock Redis client to throw an error (triggering fallback)
    const mockRedis = {
      get: async (key) => {
        throw new Error("Redis connection lost");
      }
    };
    setRedisClientForTesting(mockRedis);

    const payload = { sub: "user-123", email: "user@example.com", role: "customer", jti: "fallback-revoked-jti" };
    const token = await new jose.SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: keyId })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);

    const { req, res, next, getStatus, getResponse, isNextCalled } = mockRequestResponse(token);

    await authenticateRequest(req, res, next);

    assert.ok(!isNextCalled(), "Should fail since database returned revoked=true");
    assert.equal(getStatus(), 401);
    assert.equal(getResponse().error.message, "Invalid or expired token");
    
    // Verify HTTP check was made to the correct URL
    const hasHttpCheck = fetchUrlsCalled.some(url => url.includes("/internal/tokens/fallback-revoked-jti/revoked"));
    assert.ok(hasHttpCheck, "Should have performed HTTP callback to verify token status");
  });

  await t.test("Cache miss fallback to HTTP check: Not Revoked (returns 200)", async () => {
    clearCache();
    fetchUrlsCalled = [];
    fetchShouldFail = false;
    httpRevocationStatus = false; // DB indicates token is active

    // Mock Redis client to throw an error (triggering fallback)
    const mockRedis = {
      get: async (key) => {
        throw new Error("Redis connection lost");
      }
    };
    setRedisClientForTesting(mockRedis);

    const payload = { sub: "user-123", email: "user@example.com", role: "customer", jti: "fallback-active-jti" };
    const token = await new jose.SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: keyId })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);

    const { req, res, next, getStatus, isNextCalled } = mockRequestResponse(token);

    await authenticateRequest(req, res, next);

    assert.ok(isNextCalled(), "Should succeed since database returned revoked=false");
    assert.equal(getStatus(), 200);
    assert.equal(req.user.sub, "user-123");
  });

  await t.test("Cache miss fallback fail-closed when HTTP endpoint fails (returns 401)", async () => {
    clearCache();
    fetchUrlsCalled = [];
    fetchShouldFail = true; // DB HTTP query fails

    // Mock Redis client to throw an error (triggering fallback)
    const mockRedis = {
      get: async (key) => {
        throw new Error("Redis connection lost");
      }
    };
    setRedisClientForTesting(mockRedis);

    const payload = { sub: "user-123", email: "user@example.com", role: "customer", jti: "fail-closed-jti" };
    const token = await new jose.SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: keyId })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);

    const { req, res, next, getStatus, getResponse, isNextCalled } = mockRequestResponse(token);

    await authenticateRequest(req, res, next);

    assert.ok(!isNextCalled(), "Should fail closed on DB query failure");
    assert.equal(getStatus(), 401);
    assert.equal(getResponse().error.message, "Invalid or expired token");
  });
});

// ─── Rate-Limit Key Logic Tests ──────────────────────────────────────────────

/**
 * Extract the rate-limit key computation logic for unit testing without
 * needing a running Express server or Redis instance.
 */
function computeRateLimitKey(req, minute = "2026-01-01T00:00") {
  const tenantId = req.headers?.["x-tenant-id"] || null;
  const sellerId = req.headers?.["x-seller-id"] || null;
  const scopeKey = tenantId
    ? `${tenantId}:${sellerId || "none"}`
    : req.ip;
  return `rate-limit:${scopeKey}:${minute}`;
}

test("Rate-Limit Key — tenant + seller produces scoped key", () => {
  const req = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-abc", "x-seller-id": "seller-xyz" } };
  const key = computeRateLimitKey(req, "2026-01-01T12:34");
  assert.equal(key, "rate-limit:tenant-abc:seller-xyz:2026-01-01T12:34");
});

test("Rate-Limit Key — tenant without seller appends 'none' for seller slot", () => {
  const req = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-abc" } };
  const key = computeRateLimitKey(req, "2026-01-01T12:34");
  assert.equal(key, "rate-limit:tenant-abc:none:2026-01-01T12:34");
});

test("Rate-Limit Key — no tenant context falls back to IP", () => {
  const req = { ip: "10.0.0.1", headers: {} };
  const key = computeRateLimitKey(req, "2026-01-01T12:34");
  assert.equal(key, "rate-limit:10.0.0.1:2026-01-01T12:34");
});

test("Rate-Limit Key — different tenants produce distinct keys (no cross-tenant sharing)", () => {
  const req1 = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-A", "x-seller-id": "seller-X" } };
  const req2 = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-B", "x-seller-id": "seller-X" } };
  const key1 = computeRateLimitKey(req1, "2026-01-01T12:34");
  const key2 = computeRateLimitKey(req2, "2026-01-01T12:34");
  assert.notEqual(key1, key2, "Same IP + seller but different tenants must produce different keys");
});

test("Rate-Limit Key — different sellers within same tenant produce distinct keys", () => {
  const req1 = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-A", "x-seller-id": "seller-1" } };
  const req2 = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-A", "x-seller-id": "seller-2" } };
  const key1 = computeRateLimitKey(req1, "2026-01-01T12:34");
  const key2 = computeRateLimitKey(req2, "2026-01-01T12:34");
  assert.notEqual(key1, key2, "Different sellers within same tenant must have independent rate limits");
});

test("Rate-Limit Key — same tenant + seller in same minute share one key (counter increments on same key)", () => {
  const req = { ip: "1.2.3.4", headers: { "x-tenant-id": "tenant-A", "x-seller-id": "seller-1" } };
  const key1 = computeRateLimitKey(req, "2026-01-01T12:34");
  const key2 = computeRateLimitKey(req, "2026-01-01T12:34");
  assert.equal(key1, key2, "Identical requests within same minute must share the same key");
});
