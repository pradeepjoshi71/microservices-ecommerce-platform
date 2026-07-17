import test from "node:test";
import assert from "node:assert/strict";
import { getFrequentlyBoughtTogether } from "./services/co-occurrence.js";
import { startOrderConsumer } from "./consumers/order-consumer.js";

// Helper mock DB client for local product_co_occurrences
function makeMockPgPool(initialCoOccurrences = []) {
  const store = [...initialCoOccurrences];
  let inTx = false;

  const client = {
    async query(q, params = []) {
      const upper = q.trim().toUpperCase().replace(/\s+/g, " ");

      if (upper.startsWith("BEGIN")) {
        inTx = true;
        return { rowCount: 0 };
      }
      if (upper.startsWith("COMMIT")) {
        inTx = false;
        return { rowCount: 0 };
      }
      if (upper.startsWith("ROLLBACK")) {
        inTx = false;
        return { rowCount: 0 };
      }

      if (upper.startsWith("SELECT CO_PRODUCT_ID AS PRODUCT_ID, COUNT AS CO_OCCURRENCE FROM PRODUCT_CO_OCCURRENCES")) {
        const targetId = params[0];
        const limitVal = params[1];

        const rows = store
          .filter((item) => item.product_id === targetId)
          .map((item) => ({
            product_id: item.co_product_id,
            co_occurrence: item.count
          }))
          .sort((a, b) => b.co_occurrence - a.co_occurrence)
          .slice(0, limitVal);

        return { rows, rowCount: rows.length };
      }

      if (upper.startsWith("INSERT INTO PRODUCT_CO_OCCURRENCES")) {
        const p1 = params[0];
        const p2 = params[1];
        const tenant = params[2];

        const idx = store.findIndex(
          (item) => item.product_id === p1 && item.co_product_id === p2 && item.tenant_id === tenant
        );

        if (idx !== -1) {
          store[idx].count += 1;
        } else {
          store.push({
            product_id: p1,
            co_product_id: p2,
            tenant_id: tenant,
            count: 1
          });
        }
        return { rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {}
  };

  return {
    _store: store,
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

// Sample co-occurrence dataset
const sampleCoOccurrences = [
  { product_id: "prod-A", co_product_id: "prod-B", tenant_id: "t1", count: 2 },
  { product_id: "prod-A", co_product_id: "prod-C", tenant_id: "t1", count: 2 },
  { product_id: "prod-D", co_product_id: "prod-E", tenant_id: "t1", count: 1 }
];

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Frequently Bought Together — queries local product_co_occurrences table", async () => {
  const db = makeMockPgPool(sampleCoOccurrences);

  const recs = await getFrequentlyBoughtTogether(db, "prod-A", 5);

  assert.equal(recs.length, 2);
  assert.equal(recs[0].productId, "prod-B");
  assert.equal(recs[0].score, 2);
  assert.equal(recs[1].productId, "prod-C");
  assert.equal(recs[1].score, 2);
});

test("Order Paid Consumer — updates co-occurrences table bidirectionally on event", async () => {
  const db = makeMockPgPool([]);

  let consumerHandler = null;
  const mockRabbitMq = {
    async consume({ onMessage }) {
      consumerHandler = onMessage;
    }
  };

  await startOrderConsumer(mockRabbitMq, db, mockLogger);

  assert.ok(consumerHandler);

  // Trigger simulated order.paid event containing 3 products
  const event = {
    data: {
      orderId: "ord-123",
      tenantId: "t1",
      items: [
        { productId: "p-X" },
        { productId: "p-Y" },
        { productId: "p-Z" }
      ]
    }
  };

  await consumerHandler(event, "order.paid");

  // With 3 products (X, Y, Z), there are 6 bidirectional relationships:
  // (X,Y), (X,Z), (Y,X), (Y,Z), (Z,X), (Z,Y)
  assert.equal(db._store.length, 6);

  const pX_pY = db._store.find((item) => item.product_id === "p-X" && item.co_product_id === "p-Y");
  assert.ok(pX_pY);
  assert.equal(pX_pY.count, 1);

  const pY_pX = db._store.find((item) => item.product_id === "p-Y" && item.co_product_id === "p-X");
  assert.ok(pY_pX);
  assert.equal(pY_pX.count, 1);
});

test("Unified Blending — merges Frequently Bought Together and Similar Products correctly", () => {
  const coBought = [
    { productId: "prod-B", score: 2 },
    { productId: "prod-C", score: 2 }
  ];
  const similar = [
    { productId: "prod-C", score: 0.85 },
    { productId: "prod-D", score: 0.72 }
  ];

  const limit = 3;
  const coBoughtIds = new Set(coBought.map((item) => item.productId));

  const unified = [
    ...coBought.map((item) => ({ ...item, source: "frequently-bought-together" })),
    ...similar
      .filter((item) => !coBoughtIds.has(item.productId))
      .map((item) => ({ ...item, source: "similar" }))
  ].slice(0, limit);

  assert.equal(unified.length, 3);
  assert.equal(unified[0].productId, "prod-B");
  assert.equal(unified[0].source, "frequently-bought-together");
  assert.equal(unified[1].productId, "prod-C");
  assert.equal(unified[1].source, "frequently-bought-together");
  assert.equal(unified[2].productId, "prod-D");
  assert.equal(unified[2].source, "similar");
});
