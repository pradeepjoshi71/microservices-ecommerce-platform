import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import * as jose from "jose";
import { getSigningKey, getPublicJwks, getKid } from "./keys.js";
import { issueJwt, verifyJwt, initTokenService, revokeToken, isTokenRevoked } from "./services/token.service.js";
import { config } from "./config.js";

test("JWT RS256 & HS256 Cryptography & Verification Tests", async (t) => {
  await t.test("sign -> verify round trip (RS256)", async () => {
    const payload = { sub: "test-user-id", email: "test@example.com", role: "user" };
    
    // Sign token using the private key (RS256 is default)
    config.AUTH_ALGO = "RS256";
    const token = await issueJwt(payload, "1h");
    
    // Verify using verifyJwt
    const verifiedPayload = await verifyJwt(token);
    
    // Assert payload matches
    assert.equal(verifiedPayload.sub, payload.sub);
    assert.equal(verifiedPayload.email, payload.email);
    assert.equal(verifiedPayload.role, payload.role);
    
    // Assert protected header properties
    const header = jose.decodeProtectedHeader(token);
    assert.equal(header.kid, getKid());
    assert.equal(header.alg, "RS256");
  });

  await t.test("JWKS fields verification", () => {
    const jwks = getPublicJwks();
    const jwk = jwks[0];
    
    assert.ok(jwk.kty, "JWK should contain kty");
    assert.equal(jwk.kty, "RSA");
    assert.ok(jwk.n, "JWK should contain modulus n");
    assert.ok(jwk.e, "JWK should contain exponent e");
    assert.equal(jwk.kid, getKid());
    assert.equal(jwk.alg, "RS256");
    assert.equal(jwk.use, "sig");
  });

  await t.test("JWKS fingerprint validation", () => {
    const jwks = getPublicJwks();
    const jwk = jwks[0];

    // Compute public key fingerprint from private key to verify they match
    const privateKey = getSigningKey();
    const publicKey = crypto.createPublicKey(privateKey);
    const publicKeyDer = publicKey.export({ type: "spki", format: "der" });
    const expectedFingerprint = crypto.createHash("sha256").update(publicKeyDer).digest("hex");

    // Convert JWK back to key object to verify fingerprint
    const importedPublicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
    const importedPublicKeyDer = importedPublicKey.export({ type: "spki", format: "der" });
    const actualFingerprint = crypto.createHash("sha256").update(importedPublicKeyDer).digest("hex");

    assert.equal(actualFingerprint, expectedFingerprint, "Imported JWK public key fingerprint must match signing key public key fingerprint");
  });

  await t.test("HS256 fallback signing and verification", async () => {
    const payload = { sub: "hs256-user-id", email: "hs256@example.com", role: "admin" };
    
    // Toggle algorithm to HS256
    config.AUTH_ALGO = "HS256";
    const token = await issueJwt(payload, "1h");
    
    // Verify using verifyJwt
    const verifiedPayload = await verifyJwt(token);
    
    // Assert payload matches
    assert.equal(verifiedPayload.sub, payload.sub);
    assert.equal(verifiedPayload.email, payload.email);
    assert.equal(verifiedPayload.role, payload.role);
    
    // Assert header is HS256 without kid
    const header = jose.decodeProtectedHeader(token);
    assert.equal(header.alg, "HS256");
    assert.ok(!header.kid, "HS256 should not include a key ID (kid)");
    
    // Restore default
    config.AUTH_ALGO = "RS256";
  });

  await t.test("Backward compatibility: verify HS256 token under RS256 configuration mode", async () => {
    const payload = { sub: "compat-user-id", email: "compat@example.com", role: "user" };
    
    // Generate HS256 token explicitly
    config.AUTH_ALGO = "HS256";
    const token = await issueJwt(payload, "1h");
    
    // Switch auth mode back to RS256 (simulating active deployment state)
    config.AUTH_ALGO = "RS256";
    
    // Verify that the HS256 token is still successfully verified
    const verifiedPayload = await verifyJwt(token);
    
    assert.equal(verifiedPayload.sub, payload.sub);
    assert.equal(verifiedPayload.email, payload.email);
    assert.equal(verifiedPayload.role, payload.role);
  });

  await t.test("Token revocation, Redis cache-first, and Postgres fallback verification", async () => {
    // Set up mock DB pool and Redis client
    const mockDb = {
      rows: [],
      query(q, params) {
        if (q.trim().startsWith("INSERT")) {
          const [jti, expiresAt] = params;
          this.rows.push({ jti, expires_at: expiresAt });
          return { rowCount: 1 };
        }
        if (q.trim().startsWith("SELECT")) {
          const [jti] = params;
          const matched = this.rows.find(row => row.jti === jti);
          return matched ? { rowCount: 1, rows: [matched] } : { rowCount: 0, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }
    };

    const redisStore = {};
    const mockRedis = {
      get: async (key) => redisStore[key] || null,
      set: async (key, val, options) => {
        redisStore[key] = val;
      }
    };

    // Initialize TokenService with mock clients
    initTokenService({ pool: mockDb, redis: mockRedis });

    const payload = { sub: "revocation-user", email: "revocation@example.com", role: "user" };
    const token = await issueJwt(payload, "1h");
    const decoded = jose.decodeJwt(token);
    assert.ok(decoded.jti, "Every issued token should include a unique jti claim");

    // 1. Verify token is active originally
    const verifiedPayload = await verifyJwt(token);
    assert.equal(verifiedPayload.sub, payload.sub);

    // 2. Revoke the token
    const expDate = new Date(decoded.exp * 1000);
    await revokeToken(decoded.jti, expDate);

    // Check that it's written in mock DB and mock Redis cache
    assert.equal(redisStore[`revoked:${decoded.jti}`], "true", "Token must be written to Redis cache");
    assert.equal(mockDb.rows.length, 1, "Token must be written to Postgres DB");

    // 3. Verify that verification now throws an error
    await assert.rejects(
      async () => {
        await verifyJwt(token);
      },
      /Token has been revoked/,
      "Verifying a revoked token must throw"
    );

    // 4. Test Postgres fallback (cache eviction scenario)
    // Clear Redis cache key for this jti
    delete redisStore[`revoked:${decoded.jti}`];

    // Assert that fallback works (finds it in Postgres DB, repopulates Redis cache, and returns true)
    const isRev = await isTokenRevoked(decoded.jti);
    assert.ok(isRev, "isTokenRevoked must fall back to Postgres and return true");
    assert.equal(redisStore[`revoked:${decoded.jti}`], "true", "isTokenRevoked must repopulate cache on DB hit");
  });
});
