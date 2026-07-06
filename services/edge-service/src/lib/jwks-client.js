import * as jose from "jose";

/**
 * @file jwks-client.js
 * @description Retrieves and caches public keys from the auth-service JWKS endpoint.
 */

const cache = new Map();
const TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Fetches JWKS from the auth-service and populates the in-memory key cache.
 * @private
 */
async function fetchJwks() {
  const authServiceUrl = process.env.AUTH_SERVICE_URL || "http://localhost:4001";
  const url = `${authServiceUrl.replace(/\/$/, "")}/.well-known/jwks.json`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    if (!data || !Array.isArray(data.keys)) {
      throw new Error("Invalid JWKS payload structure");
    }

    const now = Date.now();
    for (const jwk of data.keys) {
      if (jwk.kid) {
        const publicKey = await jose.importJWK(jwk, "RS256");
        cache.set(jwk.kid, {
          key: publicKey,
          timestamp: now
        });
      }
    }
  } catch (error) {
    throw new Error(`Failed to fetch JWKS from ${url}: ${error.message}`);
  }
}

/**
 * Resolves the public key for a given key ID (kid) using a cache-first strategy.
 * If the kid is unknown or cached key is expired, triggers a fresh JWKS lookup.
 * @param {string} kid Key ID.
 * @returns {Promise<Object>} The imported public key object.
 */
export async function getPublicKey(kid) {
  const now = Date.now();
  const cached = cache.get(kid);

  // Cache-first hit with valid TTL
  if (cached && (now - cached.timestamp < TTL_MS)) {
    return cached.key;
  }

  // Refetch JWKS (handles key rotation/expiration/unknown kid)
  try {
    await fetchJwks();
  } catch (error) {
    // If fetch fails but we have a stale key in the cache, use it as fallback.
    // Otherwise, fail closed.
    if (cached) {
      return cached.key;
    }
    throw error;
  }

  const refreshed = cache.get(kid);
  if (!refreshed) {
    throw new Error(`Public key for kid "${kid}" not found in JWKS`);
  }

  return refreshed.key;
}

/**
 * Clears the internal keys cache (primarily for unit testing).
 */
export function clearCache() {
  cache.clear();
}
