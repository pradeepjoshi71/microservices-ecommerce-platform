import test from "node:test";
import assert from "node:assert/strict";
import { createOutboxWriter, OUTBOX_TABLE_SQL } from "./outbox.js";

// ─── Mock DB client ──────────────────────────────────────────────────────────

function makeClient() {
  const insertedRows = [];
  return {
    _rows: insertedRows,
    async query(sql, params) {
      const upper = sql.trim().toUpperCase();
      if (upper.startsWith("INSERT INTO OUTBOX_EVENTS")) {
        insertedRows.push({
          aggregate_type: params[0],
          aggregate_id: params[1],
          event_type: params[2],
          payload: JSON.parse(params[3]),
          tenant_id: params[4],
          published: false
        });
        return { rowCount: 1 };
      }
      return { rowCount: 0 };
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("OUTBOX_TABLE_SQL exports a non-empty SQL string with expected DDL", () => {
  assert.equal(typeof OUTBOX_TABLE_SQL, "string");
  assert.ok(OUTBOX_TABLE_SQL.includes("outbox_events"), "Must define outbox_events table");
  assert.ok(OUTBOX_TABLE_SQL.includes("published"), "Must have published column");
  assert.ok(OUTBOX_TABLE_SQL.includes("SKIP LOCKED") || OUTBOX_TABLE_SQL.includes("idx_outbox_unpublished"), "Must have unpublished index");
});

test("createOutboxWriter throws if pool is missing", () => {
  assert.throws(() => createOutboxWriter(null, "wallet"), /pool is required/);
});

test("createOutboxWriter throws if aggregateType is missing", () => {
  assert.throws(() => createOutboxWriter({}, ""), /aggregateType is required/);
});

test("write inserts correct columns into outbox_events", async () => {
  const pool = {};
  const writer = createOutboxWriter(pool, "wallet");
  const client = makeClient();

  await writer.write(client, {
    aggregateId: "wallet-123",
    eventType: "wallet.credited",
    payload: { amount: 100, currency: "INR" },
    tenantId: "11111111-1111-1111-1111-111111111111"
  });

  assert.equal(client._rows.length, 1);
  const row = client._rows[0];
  assert.equal(row.aggregate_type, "wallet");
  assert.equal(row.aggregate_id, "wallet-123");
  assert.equal(row.event_type, "wallet.credited");
  assert.deepEqual(row.payload.data, { amount: 100, currency: "INR" });
  assert.equal(row.payload.source, "wallet");
  assert.equal(row.payload.specversion, "1.0");
  assert.equal(row.tenant_id, "11111111-1111-1111-1111-111111111111");
  assert.equal(row.published, false, "Newly written event must be unpublished");
});

test("write defaults tenantId to zero UUID when omitted", async () => {
  const writer = createOutboxWriter({}, "order");
  const client = makeClient();

  await writer.write(client, { aggregateId: "ord-1", eventType: "order.placed", payload: {} });

  assert.equal(client._rows[0].tenant_id, "00000000-0000-0000-0000-000000000000");
});

test("write throws if client is missing", async () => {
  const writer = createOutboxWriter({}, "wallet");
  await assert.rejects(() => writer.write(null, { aggregateId: "x", eventType: "e", payload: {} }), /client is required/);
});

test("write throws if aggregateId is missing", async () => {
  const writer = createOutboxWriter({}, "wallet");
  const client = makeClient();
  await assert.rejects(() => writer.write(client, { aggregateId: "", eventType: "e", payload: {} }), /aggregateId is required/);
});

test("write throws if eventType is missing", async () => {
  const writer = createOutboxWriter({}, "wallet");
  const client = makeClient();
  await assert.rejects(() => writer.write(client, { aggregateId: "x", eventType: "", payload: {} }), /eventType is required/);
});

test("multiple writes accumulate in same client (same transaction simulation)", async () => {
  const writer = createOutboxWriter({}, "wallet");
  const client = makeClient();

  await writer.write(client, { aggregateId: "w-1", eventType: "wallet.credited", payload: { amount: 50 }, tenantId: "22222222-2222-2222-2222-222222222222" });
  await writer.write(client, { aggregateId: "w-1", eventType: "wallet.debited", payload: { amount: 20 }, tenantId: "22222222-2222-2222-2222-222222222222" });

  assert.equal(client._rows.length, 2);
  assert.equal(client._rows[0].event_type, "wallet.credited");
  assert.equal(client._rows[1].event_type, "wallet.debited");
});

test("write rejects non-compliant writes (e.g. invalid tenantId UUID)", async () => {
  const writer = createOutboxWriter({}, "wallet");
  const client = makeClient();
  await assert.rejects(
    () => writer.write(client, {
      aggregateId: "w-1",
      eventType: "wallet.credited",
      payload: { amount: 50 },
      tenantId: "not-a-uuid"
    }),
    /invalid/i
  );
});
