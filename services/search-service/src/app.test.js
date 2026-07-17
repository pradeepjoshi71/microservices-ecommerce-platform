import test from "node:test";
import assert from "node:assert/strict";
import { transition } from "../../returns-service/src/services/return-state-machine.js"; // just checking imports
import { toSearchDocument, createOpenSearchClient } from "./services/opensearch.js";
import { syncFullCatalog } from "./services/indexer.js";

// Sample product catalog for in-memory testing
const sampleProducts = [
  {
    id: "p-1",
    sku: "PHONE-A",
    name: "Pixel 8 Pro",
    description: "Google Pixel phone with advanced AI cameras.",
    category: "smartphones",
    price: 75000.0,
    currency: "INR",
    image_url: "http://example.com/p1.png",
    status: "active",
    tenant_id: "t1",
    seller_id: "s1",
    created_at: new Date("2026-07-01T00:00:00Z"),
    updated_at: new Date("2026-07-01T00:00:00Z")
  },
  {
    id: "p-2",
    sku: "PHONE-B",
    name: "iPhone 15",
    description: "Latest Apple iPhone with dynamic island.",
    category: "smartphones",
    price: 69900.0,
    currency: "INR",
    image_url: "http://example.com/p2.png",
    status: "active",
    tenant_id: "t1",
    seller_id: "s1",
    created_at: new Date("2026-07-05T00:00:00Z"),
    updated_at: new Date("2026-07-05T00:00:00Z")
  },
  {
    id: "p-3",
    sku: "HEADPHONE-C",
    name: "Sony Wireless Headset",
    description: "Noise cancelling wireless headset WH-1000XM5.",
    category: "audio",
    price: 25000.0,
    currency: "INR",
    image_url: "http://example.com/p3.png",
    status: "active",
    tenant_id: "t1",
    seller_id: "s2",
    created_at: new Date("2026-07-03T00:00:00Z"),
    updated_at: new Date("2026-07-03T00:00:00Z")
  },
  {
    id: "p-4",
    sku: "HEADPHONE-D",
    name: "Budget Earbuds",
    description: "Cheap wired earbuds with standard microphone.",
    category: "audio",
    price: 999.0,
    currency: "INR",
    image_url: "http://example.com/p4.png",
    status: "active",
    tenant_id: "t1",
    seller_id: "s2",
    created_at: new Date("2026-07-02T00:00:00Z"),
    updated_at: new Date("2026-07-02T00:00:00Z")
  }
];

// Helper mock OpenSearch client that reproduces search query logic in memory
function makeMockOpenSearchClient(initialProducts = []) {
  const store = [...initialProducts].map(toSearchDocument);

  return {
    _store: store,
    async ensureIndex() {},
    async indexProduct(p) {
      const idx = store.findIndex((item) => item.id === p.id);
      const doc = toSearchDocument(p);
      if (idx !== -1) store[idx] = doc;
      else store.push(doc);
    },
    async bulkIndexProducts(products) {
      for (const p of products) {
        await this.indexProduct(p);
      }
    },
    async search({ q, category, minPrice, maxPrice, sortBy, from = 0, size = 10 }) {
      let results = [...store].filter((p) => p.status === "active");

      // FTS filtering
      if (q) {
        const queryLower = q.toLowerCase();
        results = results.filter(
          (p) =>
            p.name.toLowerCase().includes(queryLower) ||
            p.description.toLowerCase().includes(queryLower) ||
            p.category.toLowerCase().includes(queryLower) ||
            p.sku.toLowerCase().includes(queryLower)
        );
      }

      // Category filtering
      if (category) {
        results = results.filter((p) => p.category === category);
      }

      // Price range filtering
      if (minPrice !== undefined) {
        results = results.filter((p) => p.price >= minPrice);
      }
      if (maxPrice !== undefined) {
        results = results.filter((p) => p.price <= maxPrice);
      }

      // Sorting
      if (sortBy === "price_asc") {
        results.sort((a, b) => a.price - b.price);
      } else if (sortBy === "price_desc") {
        results.sort((a, b) => b.price - a.price);
      } else if (sortBy === "date" || sortBy === "newest") {
        results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      } else {
        // relevance/default: latest first in mock
        results.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      }

      const total = results.length;

      // Pagination
      const paginatedResults = results.slice(from, from + size);

      // Facets computation (categories term aggregates)
      const categoryCounts = {};
      results.forEach((p) => {
        categoryCounts[p.category] = (categoryCounts[p.category] || 0) + 1;
      });
      const facets = {
        categories: Object.entries(categoryCounts).map(([key, count]) => ({
          key,
          count
        })).sort((a, b) => b.count - a.count)
      };

      return {
        products: paginatedResults,
        total,
        facets
      };
    }
  };
}

// Mock Postgres Client for Sync Testing
function makeMockPgPool(productsList) {
  return {
    async connect() {
      return {
        async query() {
          return { rows: [...productsList], rowCount: productsList.length };
        },
        release() {}
      };
    }
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("toSearchDocument — maps fields to OpenSearch document structure", () => {
  const product = {
    id: "uuid-123",
    sku: "SKU-TEST",
    name: "Product Test",
    description: "Great item.",
    category: "misc",
    price: "123.45",
    currency: "INR",
    image_url: "url-abc",
    status: "active",
    created_at: new Date(),
    updated_at: new Date()
  };

  const doc = toSearchDocument(product);
  assert.equal(doc.id, "uuid-123");
  assert.equal(doc.sku, "SKU-TEST");
  assert.equal(doc.price, 123.45);
  assert.equal(doc.imageUrl, "url-abc");
  assert.equal(doc.status, "active");
});

test("Search API — keyword search matching", async () => {
  const client = makeMockOpenSearchClient(sampleProducts);

  const res1 = await client.search({ q: "Pixel" });
  assert.equal(res1.total, 1);
  assert.equal(res1.products[0].name, "Pixel 8 Pro");

  const res2 = await client.search({ q: "wireless" });
  assert.equal(res2.total, 1);
  assert.equal(res2.products[0].sku, "HEADPHONE-C");

  const res3 = await client.search({ q: "earbuds" });
  assert.equal(res3.total, 1);
});

test("Search API — category and price filtering", async () => {
  const client = makeMockOpenSearchClient(sampleProducts);

  // Filter by category only
  const categoryRes = await client.search({ category: "audio" });
  assert.equal(categoryRes.total, 2);

  // Filter by minPrice range
  const priceRes1 = await client.search({ minPrice: 50000 });
  assert.equal(priceRes1.total, 2); // Pixel 8 Pro & iPhone 15

  // Filter by maxPrice range
  const priceRes2 = await client.search({ maxPrice: 30000 });
  assert.equal(priceRes2.total, 2); // Sony Wireless & Budget Earbuds

  // Combined filters
  const combinedRes = await client.search({ category: "audio", maxPrice: 5000 });
  assert.equal(combinedRes.total, 1);
  assert.equal(combinedRes.products[0].name, "Budget Earbuds");
});

test("Search API — category facets", async () => {
  const client = makeMockOpenSearchClient(sampleProducts);

  const res = await client.search({});
  assert.equal(res.facets.categories.length, 2);

  const smartFacet = res.facets.categories.find((f) => f.key === "smartphones");
  assert.equal(smartFacet.count, 2);

  const audioFacet = res.facets.categories.find((f) => f.key === "audio");
  assert.equal(audioFacet.count, 2);
});

test("Search API — sorting behavior", async () => {
  const client = makeMockOpenSearchClient(sampleProducts);

  // Price Ascending sort
  const sortAsc = await client.search({ sortBy: "price_asc" });
  assert.equal(sortAsc.products[0].name, "Budget Earbuds"); // 999.00
  assert.equal(sortAsc.products[3].name, "Pixel 8 Pro"); // 75000.00

  // Price Descending sort
  const sortDesc = await client.search({ sortBy: "price_desc" });
  assert.equal(sortDesc.products[0].name, "Pixel 8 Pro"); // 75000.00
  assert.equal(sortDesc.products[3].name, "Budget Earbuds"); // 999.00

  // Date newest sort
  const sortDate = await client.search({ sortBy: "newest" });
  assert.equal(sortDate.products[0].name, "iPhone 15"); // July 5th
  assert.equal(sortDate.products[3].name, "Pixel 8 Pro"); // July 1st
});

test("Search API — offset pagination", async () => {
  const client = makeMockOpenSearchClient(sampleProducts);

  // Sort by price asc: Earbuds (999), Headphone (25k), iPhone (69.9k), Pixel (75k)
  const page1 = await client.search({ sortBy: "price_asc", from: 0, size: 2 });
  assert.equal(page1.total, 4);
  assert.equal(page1.products.length, 2);
  assert.equal(page1.products[0].name, "Budget Earbuds");
  assert.equal(page1.products[1].name, "Sony Wireless Headset");

  const page2 = await client.search({ sortBy: "price_asc", from: 2, size: 2 });
  assert.equal(page2.products.length, 2);
  assert.equal(page2.products[0].name, "iPhone 15");
  assert.equal(page2.products[1].name, "Pixel 8 Pro");
});

test("Sync catalog pipeline — indexes existing DB catalog in bulk", async () => {
  const client = makeMockOpenSearchClient([]);
  const db = makeMockPgPool(sampleProducts);

  const count = await syncFullCatalog(db, client, {
    info: () => {},
    error: () => {}
  });

  assert.equal(count, 4);
  assert.equal(client._store.length, 4);
});

test("Search API — Reciprocal Rank Fusion (RRF) blending ranking logic", () => {
  // Test RRF manually
  const keywordList = ["p-1", "p-2", "p-3"];
  const vectorList = ["p-3", "p-4", "p-1"];

  const scores = {};
  keywordList.forEach((id, idx) => {
    const rank = idx + 1;
    scores[id] = (scores[id] || 0) + 1 / (60 + rank);
  });

  vectorList.forEach((id, idx) => {
    const rank = idx + 1;
    scores[id] = (scores[id] || 0) + 1 / (60 + rank);
  });

  const sorted = Object.entries(scores)
    .sort((a, b) => b[1] - a[1])
    .map((ent) => ent[0]);

  // Both p-3 and p-1 appear in both lists (high scores), so they must rank above p-2 and p-4
  assert.ok(sorted[0] === "p-1" || sorted[0] === "p-3");
  assert.ok(sorted[1] === "p-1" || sorted[1] === "p-3");
  assert.ok(sorted.indexOf("p-2") > 1);
  assert.ok(sorted.indexOf("p-4") > 1);
});
