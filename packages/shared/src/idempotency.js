/**
 * Redis-backed idempotency store.
 *
 * Usage (in an Express route):
 *   const key = req.headers['idempotency-key'];
 *   if (key) {
 *     const { exists, response } = await checkIdempotency(redis, config.SERVICE_NAME, key);
 *     if (exists) { res.json(response); return; }
 *   }
 *   // ... do work ...
 *   const response = { result: 'ok' };
 *   if (key) await setIdempotency(redis, config.SERVICE_NAME, key, response);
 *   res.json(response);
 */

const KEY_PREFIX = "idempotency";
const DEFAULT_TTL_SECONDS = 86_400; // 24 hours

/**
 * Checks whether an idempotency key has already been processed.
 *
 * @param {import('redis').RedisClientType} redis
 * @param {string} serviceName
 * @param {string} key
 * @returns {Promise<{ exists: boolean, response: object|null }>}
 */
export async function checkIdempotency(redis, serviceName, key) {
  const redisKey = `${KEY_PREFIX}:${serviceName}:${key}`;
  const raw = await redis.get(redisKey);

  if (raw === null) {
    return { exists: false, response: null };
  }

  try {
    return { exists: true, response: JSON.parse(raw) };
  } catch {
    return { exists: false, response: null };
  }
}

/**
 * Stores the response for an idempotency key.
 *
 * @param {import('redis').RedisClientType} redis
 * @param {string} serviceName
 * @param {string} key
 * @param {object} response
 * @param {number} [ttlSeconds=86400]
 */
export async function setIdempotency(redis, serviceName, key, response, ttlSeconds = DEFAULT_TTL_SECONDS) {
  const redisKey = `${KEY_PREFIX}:${serviceName}:${key}`;
  await redis.set(redisKey, JSON.stringify(response), { EX: ttlSeconds });
}

/**
 * Express middleware factory: intercepts requests with an `Idempotency-Key` header.
 * On cache hit → returns the stored response immediately.
 * On cache miss → processes normally, stores the response after the handler returns.
 *
 * Usage: router.post('/credit', idempotencyMiddleware(redis, 'wallet-service'), handler)
 *
 * @param {import('redis').RedisClientType} redis
 * @param {string} serviceName
 * @returns {import('express').RequestHandler}
 */
export function idempotencyMiddleware(redis, serviceName) {
  return async (req, res, next) => {
    const key = req.headers["idempotency-key"];
    if (!key) {
      next();
      return;
    }

    try {
      const { exists, response } = await checkIdempotency(redis, serviceName, key);
      if (exists) {
        res.setHeader("X-Idempotency-Replayed", "true");
        res.json(response);
        return;
      }
    } catch {
      // Redis failure → degrade gracefully, process normally
      next();
      return;
    }

    // Intercept res.json to capture and store the response
    const originalJson = res.json.bind(res);
    res.json = async (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        try {
          await setIdempotency(redis, serviceName, key, body);
        } catch {
          // Ignore storage errors — don't break the response
        }
      }
      return originalJson(body);
    };

    next();
  };
}
