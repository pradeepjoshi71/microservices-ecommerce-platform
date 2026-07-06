import * as jose from "jose";
import { getPublicKey } from "../lib/jwks-client.js";
import { z } from "zod";
import { createRedisConnection } from "@msep/shared";

const tokenPayloadSchema = z.object({
  sub: z.string(),
  email: z.string().email(),
  role: z.string(),
  jti: z.string().optional()
});

let redisClient = null;

/**
 * Lazily initializes and returns the shared Redis client.
 * @returns {Promise<Object>} Redis client connection.
 */
async function getRedisClient() {
  if (!redisClient) {
    const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
    redisClient = await createRedisConnection(redisUrl);
  }
  return redisClient;
}

/**
 * Checks if a token (by its jti) has been revoked.
 * Uses shared Redis cache-first, with fallback to auth-service internal endpoint.
 * @param {string} jti JWT ID.
 * @returns {Promise<boolean>} True if revoked, false otherwise.
 */
async function isRevoked(jti) {
  if (!jti) return false;

  // 1. Shared Redis check (fast-path, <5ms)
  try {
    const redis = await getRedisClient();
    const cached = await redis.get(`revoked:${jti}`);
    if (cached === "true") {
      return true;
    }
  } catch (redisError) {
    // 2. Fallback to auth-service internal HTTP check on Redis error
    try {
      const authServiceUrl = process.env.AUTH_SERVICE_URL || "http://localhost:4001";
      const url = `${authServiceUrl.replace(/\/$/, "")}/internal/tokens/${jti}/revoked`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        return data.revoked;
      }
    } catch (httpError) {
      // Fail closed
      return true;
    }
  }

  return false;
}

/**
 * Express middleware to authenticate requests in edge-service.
 * Decodes header to dynamically verify RS256 (via JWKS) or HS256 (via shared secret) tokens.
 * Validates revocation status (jti check).
 */
export async function authenticateRequest(req, res, next) {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return res.status(401).json({
      error: { message: "Missing bearer token" }
    });
  }

  const token = authorization.replace("Bearer ", "");

  try {
    const header = jose.decodeProtectedHeader(token);
    const alg = header.alg;

    let payload;

    if (alg === "RS256") {
      if (!header.kid) {
        return res.status(401).json({
          error: { message: "Invalid or expired token" }
        });
      }
      const publicKey = await getPublicKey(header.kid);
      const result = await jose.jwtVerify(token, publicKey);
      payload = result.payload;
    } else if (alg === "HS256") {
      const secret = process.env.JWT_SECRET || "change-me-in-real-environments";
      const secretKey = new TextEncoder().encode(secret);
      const result = await jose.jwtVerify(token, secretKey);
      payload = result.payload;
    } else {
      return res.status(401).json({
        error: { message: "Invalid or expired token" }
      });
    }

    // Check revocation if jti is present
    if (payload.jti) {
      const revoked = await isRevoked(payload.jti);
      if (revoked) {
        return res.status(401).json({
          error: { message: "Invalid or expired token" }
        });
      }
    }

    // Validate claims structure
    req.user = tokenPayloadSchema.parse(payload);
    next();
  } catch (error) {
    return res.status(401).json({
      error: { message: "Invalid or expired token" }
    });
  }
}

/**
 * Clears the cached Redis client connection (primarily for testing cleanup).
 */
export async function closeRedisConnection() {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch (_err) {}
    redisClient = null;
  }
}

/**
 * Sets the Redis client directly (for testing).
 * @param {Object} client Mock or real Redis client.
 */
export function setRedisClientForTesting(client) {
  redisClient = client;
}
