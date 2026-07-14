import test from "node:test";
import assert from "node:assert/strict";
import { relayDbEvents, setRabbitMq } from "./relay.js";
import { config } from "./config.js";

// Mock RabbitMQ Client
function makeMockRabbitMq(shouldFail = false) {
  const published = [];
  return {
    _published: published,
    async publish(routingKey, payload, headers) {
      if (shouldFail) throw new Error("Mock RabbitMQ publish failure");
      published.push({ routingKey, payload, headers });
    }
  };
}

// Mock PostgreSQL pool
function makeMockPool(events = []) {
  const store = [...events];
  let committed = false;
  let rolledBack = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase();
      if (upper.startsWith("BEGIN")) {
        return { rowCount: 0 };
      }
      if (upper.startsWith("COMMIT")) {
        committed = true;
        return { rowCount: 0 };
      }
      if (upper.startsWith("ROLLBACK")) {
        rolledBack = true;
        return { rowCount: 0 };
      }
      if (upper.startsWith("SELECT") && upper.includes("OUTBOX_EVENTS")) {
        // Return only unpublished events
        const rows = store.filter((e) => !e.published);
        return { rows: rows.slice(0, config.BATCH_SIZE), rowCount: Math.min(rows.length, config.BATCH_SIZE) };
      }
      if (upper.startsWith("UPDATE OUTBOX_EVENTS")) {
        const id = params[0];
        const event = store.find((e) => e.id === id);
        if (event) {
          event.published = true;
          event.published_at = new Date();
          return { rowCount: 1 };
        }
        return { rowCount: 0 };
      }
      return { rowCount: 0 };
    },
    release() {}
  };

  return {
    _store: store,
    _committed() { return committed; },
    _rolledBack() { return rolledBack; },
    async connect() {
      return client;
    }
  };
}

// ─── Relay tests ─────────────────────────────────────────────────────────────

test("relayDbEvents — succeeds, publishes to RabbitMQ and marks row as published", async () => {
  const mockEvent = {
    id: "evt-1",
    aggregate_type: "wallet",
    aggregate_id: "w-1",
    event_type: "wallet.credited",
    payload: { amount: 100 },
    tenant_id: "tenant-abc",
    published: false
  };

  const pool = makeMockPool([mockEvent]);
  const rabbit = makeMockRabbitMq(false);
  setRabbitMq(rabbit);

  const count = await relayDbEvents("wallet", pool);
  assert.equal(count, 1, "Should process 1 event");
  assert.equal(rabbit._published.length, 1);
  assert.equal(rabbit._published[0].routingKey, "wallet.credited");
  assert.deepEqual(rabbit._published[0].payload, { amount: 100 });
  assert.equal(rabbit._published[0].headers["x-tenant-id"], "tenant-abc");
  assert.equal(pool._store[0].published, true, "Event should be marked published in store");
  assert.ok(pool._committed(), "Transaction should be committed");
});

test("relayDbEvents — RabbitMQ publish fails: rolls back transaction, leaves event unpublished", async () => {
  const mockEvent = {
    id: "evt-1",
    aggregate_type: "wallet",
    aggregate_id: "w-1",
    event_type: "wallet.credited",
    payload: { amount: 100 },
    tenant_id: "tenant-abc",
    published: false
  };

  const pool = makeMockPool([mockEvent]);
  const rabbit = makeMockRabbitMq(true); // Will fail on publish
  setRabbitMq(rabbit);

  await assert.rejects(
    () => relayDbEvents("wallet", pool),
    /Mock RabbitMQ publish failure/
  );

  assert.equal(pool._store[0].published, false, "Event should NOT be marked published");
  assert.ok(pool._rolledBack(), "Transaction should be rolled back");
  assert.ok(!pool._committed(), "Transaction should NOT be committed");
});

test("relayDbEvents — no events to process: returns 0 and does not publish", async () => {
  const pool = makeMockPool([]);
  const rabbit = makeMockRabbitMq(false);
  setRabbitMq(rabbit);

  const count = await relayDbEvents("wallet", pool);
  assert.equal(count, 0);
  assert.equal(rabbit._published.length, 0);
});
