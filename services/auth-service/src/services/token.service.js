import crypto from "node:crypto";
import * as jose from "jose";
import { getSigningKey, getPublicJwks, getKid } from "../keys.js";
import { config } from "../config.js";

/**
 * @file token.service.js
 * @description Provides token signing, verification, and revocation services with Redis caching.
 */

let dbPool;
let redisClient;

/**
 * Initializes the token service with database and Redis clients.
 * @param {Object} params
 * @param {Object} params.pool Postgres pool.
 * @param {Object} params.redis Redis client.
 */
export function initTokenService({ pool, redis }) {
  dbPool = pool;
  redisClient = redis;
}

/**
 * Signs a JWT token depending on the configured algorithm (RS256 or HS256).
 * Automatically appends a unique jti (JWT ID) claim.
 * @param {Object} payload Token payload claims.
 * @param {string} [expiresIn="8h"] Token expiration time.
 * @returns {Promise<string>} Signed token.
 */
export async function issueJwt(payload, expiresIn = "8h") {
  const algo = config.AUTH_ALGO;
  const jti = crypto.randomUUID();
  const claims = { ...payload, jti };

  if (algo === "RS256") {
    const privateKey = getSigningKey();
    const kid = getKid();

    return await new jose.SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(privateKey);
  } else {
    // HS256 fallback path
    const secretKey = new TextEncoder().encode(config.JWT_SECRET);
    return await new jose.SignJWT(claims)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(secretKey);
  }
}

/**
 * Verifies a JWT token supporting both RS256 and HS256 algorithms.
 * Checks revocation status after signature verification.
 * @param {string} token JWT token string.
 * @returns {Promise<Object>} Verified payload.
 */
export async function verifyJwt(token) {
  try {
    const header = jose.decodeProtectedHeader(token);
    const alg = header.alg;

    let payload;

    if (alg === "RS256") {
      const jwks = getPublicJwks();
      const jwk = jwks[0];
      const publicKey = await jose.importJWK(jwk, "RS256");
      const result = await jose.jwtVerify(token, publicKey);
      payload = result.payload;
    } else if (alg === "HS256") {
      const secretKey = new TextEncoder().encode(config.JWT_SECRET);
      const result = await jose.jwtVerify(token, secretKey);
      payload = result.payload;
    } else {
      throw new Error(`Unsupported algorithm: ${alg}`);
    }

    // Verify revocation status using jti claim
    if (payload.jti) {
      const revoked = await isTokenRevoked(payload.jti);
      if (revoked) {
        throw new Error("Token has been revoked");
      }
    }

    return payload;
  } catch (error) {
    throw new Error(`JWT verification failed: ${error.message}`);
  }
}

/**
 * Revokes a token by inserting it into PostgreSQL and caching it in Redis.
 * @param {string} jti Unique token ID.
 * @param {Date} expiresAt Token expiration time.
 */
export async function revokeToken(jti, expiresAt) {
  if (!jti) return;

  const expDate = new Date(expiresAt);
  const ttlSeconds = Math.max(0, Math.ceil((expDate.getTime() - Date.now()) / 1000));

  // Write to Postgres
  if (dbPool) {
    await dbPool.query(
      `
        INSERT INTO revoked_tokens (jti, expires_at)
        VALUES ($1, $2)
        ON CONFLICT (jti) DO NOTHING
      `,
      [jti, expDate]
    );
  }

  // Write to Redis
  if (redisClient && ttlSeconds > 0) {
    await redisClient.set(`revoked:${jti}`, "true", { EX: ttlSeconds });
  }
}

/**
 * Checks if a token is revoked, using Redis cache-first and falling back to PostgreSQL.
 * @param {string} jti Unique token ID.
 * @returns {Promise<boolean>} True if revoked, false otherwise.
 */
export async function isTokenRevoked(jti) {
  if (!jti) return false;

  // 1. Cache-first check in Redis
  if (redisClient) {
    const cached = await redisClient.get(`revoked:${jti}`);
    if (cached === "true") {
      return true;
    }
  }

  // 2. Fallback to PostgreSQL
  if (dbPool) {
    const result = await dbPool.query(
      `
        SELECT jti, expires_at
        FROM revoked_tokens
        WHERE jti = $1
      `,
      [jti]
    );

    if (result.rowCount > 0) {
      const row = result.rows[0];
      const expiresAt = new Date(row.expires_at);
      const ttlSeconds = Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));

      // Repopulate cache
      if (redisClient && ttlSeconds > 0) {
        await redisClient.set(`revoked:${jti}`, "true", { EX: ttlSeconds });
      }
      return true;
    }
  }

  return false;
}
