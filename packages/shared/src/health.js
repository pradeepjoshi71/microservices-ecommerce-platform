export const activeConnections = {
  postgres: [],
  redis: [],
  rabbitmq: []
};

export async function checkHealth(checks = {}) {
  const details = {};
  let overallHealthy = true;

  for (const [name, checkFn] of Object.entries(checks)) {
    try {
      if (typeof checkFn !== "function") {
        throw new Error(`Checker for ${name} is not a function`);
      }
      const res = await checkFn();
      details[name] = {
        status: "UP",
        timestamp: new Date().toISOString(),
        ...(res ? { details: res } : {})
      };
    } catch (error) {
      overallHealthy = false;
      details[name] = {
        status: "DOWN",
        timestamp: new Date().toISOString(),
        error: error.message
      };
    }
  }

  return {
    status: overallHealthy ? "UP" : "DOWN",
    timestamp: new Date().toISOString(),
    details
  };
}

export function createPgHealthChecker(pool) {
  return async () => {
    if (!pool) {
      throw new Error("PostgreSQL pool not initialized");
    }
    const start = Date.now();
    await pool.query("SELECT 1");
    return { latencyMs: Date.now() - start };
  };
}

export function createRedisHealthChecker(redisClient) {
  return async () => {
    if (!redisClient) {
      throw new Error("Redis client not initialized");
    }
    const start = Date.now();
    await redisClient.ping();
    return { latencyMs: Date.now() - start };
  };
}

export function createRabbitMqHealthChecker(rabbitMqClient) {
  return async () => {
    if (!rabbitMqClient) {
      throw new Error("RabbitMQ client not initialized");
    }
    return { status: "active" };
  };
}
