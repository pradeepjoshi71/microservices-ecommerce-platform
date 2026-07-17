import test from "node:test";
import assert from "node:assert/strict";
import { generateMockEmbedding } from "./routes/embeddings.js";
import { startProductConsumer } from "./consumers/product-consumer.js";

// Helper mock DB client
function makeMockPgPool() {
  const store = [];
  let queryExecuted = false;

  const client = {
    async query(q, params = []) {
      queryExecuted = true;
      if (q.trim().toUpperCase().startsWith("INSERT INTO PRODUCT_EMBEDDINGS")) {
        const row = {
          product_id: params[0],
          tenant_id: params[1],
          embedding: params[2],
          updated_at: new Date()
        };
        const idx = store.findIndex((r) => r.product_id === row.product_id && r.tenant_id === row.tenant_id);
        if (idx !== -1) {
          store[idx] = row;
        } else {
          store.push(row);
        }
        return { rows: [row], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _store: store,
    _queryExecuted() { return queryExecuted; },
    async connect() {
      return client;
    },
    async query(q, params = []) {
      return client.query(q, params);
    }
  };
}

const mockLogger = {
  info: () => {},
  warn: () => {},
  error: () => {}
};

// ─── Tests ───────────────────────────────────────────────────────────────────

test("generateMockEmbedding — generates unit vectors of size 1536", () => {
  const text = "Sony wireless noise cancelling headset";
  const vector = generateMockEmbedding(text);

  assert.equal(vector.length, 1536);

  // Assert it is normalized to unit length: sum of squares is ~1
  const sumSquares = vector.reduce((sum, v) => sum + v * v, 0);
  assert.ok(Math.abs(sumSquares - 1.0) < 1e-4, `Expected unit magnitude, got sum of squares: ${sumSquares}`);
});

test("generateMockEmbedding — is deterministic for the same text input", () => {
  const text1 = "Pixel 8 Pro Smartphone";
  const text2 = "Pixel 8 Pro Smartphone";
  const text3 = "Different Text";

  const v1 = generateMockEmbedding(text1);
  const v2 = generateMockEmbedding(text2);
  const v3 = generateMockEmbedding(text3);

  assert.deepEqual(v1, v2, "Same text must yield identical vectors");
  assert.notDeepEqual(v1, v3, "Different text must yield different vectors");
});

test("Product Consumer — generates and inserts embedding on event", async () => {
  const pool = makeMockPgPool();

  let messageHandler = null;
  const mockRabbitMq = {
    async consume({ onMessage }) {
      messageHandler = onMessage;
    }
  };

  await startProductConsumer(mockRabbitMq, pool, mockLogger);

  assert.ok(messageHandler);

  // Trigger simulated event
  const productEvent = {
    data: {
      id: "prod-123-uuid",
      name: "Pixel Tablet",
      description: "Google Pixel Tablet with speaker dock.",
      tenantId: "tenant-abc",
      status: "active"
    }
  };

  await messageHandler(productEvent, "product.created");

  assert.equal(pool._store.length, 1);
  assert.equal(pool._store[0].product_id, "prod-123-uuid");
  assert.equal(pool._store[0].tenant_id, "tenant-abc");
  assert.equal(pool._store[0].embedding.length, 1536);
});
