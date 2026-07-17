import test from "node:test";
import assert from "node:assert/strict";
import { checkHealth, createPgHealthChecker, createRedisHealthChecker, createRabbitMqHealthChecker } from "./health.js";

test("Health check module tests", async (t) => {
  await t.test("Returns UP when all checkers succeed", async () => {
    const checks = {
      db: async () => ({ latencyMs: 5 }),
      redis: async () => ({ latencyMs: 2 })
    };
    const health = await checkHealth(checks);
    assert.equal(health.status, "UP");
    assert.equal(health.details.db.status, "UP");
    assert.equal(health.details.db.details.latencyMs, 5);
  });

  await t.test("Returns DOWN when a checker fails", async () => {
    const checks = {
      db: async () => ({ latencyMs: 5 }),
      redis: async () => { throw new Error("Connection failed"); }
    };
    const health = await checkHealth(checks);
    assert.equal(health.status, "DOWN");
    assert.equal(health.details.redis.status, "DOWN");
    assert.equal(health.details.redis.error, "Connection failed");
  });

  await t.test("PG Health Checker handles missing pool", async () => {
    const check = createPgHealthChecker(null);
    await assert.rejects(check(), /initialized/);
  });

  await t.test("Redis Health Checker handles missing client", async () => {
    const check = createRedisHealthChecker(null);
    await assert.rejects(check(), /initialized/);
  });

  await t.test("RabbitMQ Health Checker handles missing client", async () => {
    const check = createRabbitMqHealthChecker(null);
    await assert.rejects(check(), /initialized/);
  });

  await t.test("RabbitMQ Health Checker succeeds on valid client", async () => {
    const check = createRabbitMqHealthChecker({});
    const res = await check();
    assert.equal(res.status, "active");
  });
});
