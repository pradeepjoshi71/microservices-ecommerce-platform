/**
 * AI Rate Limiter Middleware
 * Implements strict cost-isolation rate limiting by tracking consumption in Redis
 * using a separate 'rate-limit:ai:' namespace to ensure it doesn't affect commerce limits.
 *
 * @param {object} opts
 * @param {object} opts.redis - Redis connection client
 * @param {number} opts.limit - Maximum requests permitted per minute
 * @param {object} opts.logger - Pino logger
 * @returns {import('express').RequestHandler}
 */
export function createAiRateLimiter({ redis, limit, logger }) {
  return async function rateLimit(req, res, next) {
    if (!redis) {
      next();
      return;
    }

    const tenantId = req.headers["x-tenant-id"] || null;
    const sellerId = req.headers["x-seller-id"] || null;
    const customerId = req.user?.sub || null;

    // Build the scoping key: customer ID takes precedence, falling back to IP
    let scopeKey;
    if (tenantId) {
      scopeKey = `${tenantId}:${sellerId || "none"}:${customerId || "anonymous"}`;
    } else {
      scopeKey = customerId || req.ip;
    }

    const minute = new Date().toISOString().slice(0, 16);
    // Cost isolation namespace: rate-limit:ai:
    const key = `rate-limit:ai:${scopeKey}:${minute}`;

    try {
      const current = await redis.incr(key);

      if (current === 1) {
        await redis.expire(key, 60);
      }

      if (current > limit) {
        logger.warn({ event: "ai.rate_limit.exceeded", key, count: current, limit });
        res.status(429).json({
          error: { message: "AI rate limit exceeded. Try again shortly." }
        });
        return;
      }

      next();
    } catch (err) {
      logger.error({ event: "ai.rate_limit.error", message: err.message });
      // Fail open to avoid blocking operations, but log it
      next();
    }
  };
}
