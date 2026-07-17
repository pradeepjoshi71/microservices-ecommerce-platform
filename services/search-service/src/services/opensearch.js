import { createServiceClient } from "@msep/shared";

export function toSearchDocument(product) {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    category: product.category,
    price: Number(product.price),
    currency: product.currency,
    imageUrl: product.image_url || product.imageUrl,
    status: product.status,
    createdAt: product.created_at || product.createdAt,
    updatedAt: product.updated_at || product.updatedAt
  };
}

export function createOpenSearchClient({ endpoint, indexName, logger }) {
  const client = createServiceClient({
    baseURL: endpoint
  });

  return {
    async ensureIndex() {
      try {
        await client.head(`/${indexName}`);
      } catch (error) {
        if (error.response?.status !== 404) {
          throw error;
        }

        await client.put(`/${indexName}`, {
          settings: {
            index: {
              number_of_shards: 1,
              number_of_replicas: 0
            }
          },
          mappings: {
            properties: {
              id: { type: "keyword" },
              sku: { type: "keyword" },
              name: { type: "text" },
              description: { type: "text" },
              category: { type: "keyword" },
              price: { type: "double" },
              currency: { type: "keyword" },
              imageUrl: { type: "keyword", index: false },
              status: { type: "keyword" },
              createdAt: { type: "date" },
              updatedAt: { type: "date" }
            }
          }
        });

        logger?.info?.({
          event: "search.index.created",
          indexName
        });
      }
    },

    async indexProduct(product) {
      await client.put(`/${indexName}/_doc/${product.id}`, toSearchDocument(product), {
        params: { refresh: "wait_for" }
      });
    },

    async bulkIndexProducts(products) {
      if (!products || products.length === 0) return;
      const body = products.flatMap((p) => [
        { index: { _index: indexName, _id: p.id } },
        toSearchDocument(p)
      ]);

      // OpenSearch bulk endpoint requires NDJSON payload (lines ending with \n)
      const payload = body.map((obj) => JSON.stringify(obj)).join("\n") + "\n";
      await client.post("/_bulk", payload, {
        headers: { "Content-Type": "application/x-ndjson" },
        params: { refresh: "wait_for" }
      });
    },

    async search({ q, category, minPrice, maxPrice, sortBy, from = 0, size = 10 }) {
      const must = [];
      const filter = [{ term: { status: "active" } }];

      if (q) {
        must.push({
          multi_match: {
            query: q,
            fields: ["name^3", "description", "category", "sku"]
          }
        });
      }

      if (category) {
        filter.push({ term: { category } });
      }

      if (minPrice !== undefined || maxPrice !== undefined) {
        const range = {};
        if (minPrice !== undefined) range.gte = Number(minPrice);
        if (maxPrice !== undefined) range.lte = Number(maxPrice);
        filter.push({ range: { price: range } });
      }

      let sort = [];
      if (sortBy === "price_asc") {
        sort = [{ price: "asc" }];
      } else if (sortBy === "price_desc") {
        sort = [{ price: "desc" }];
      } else if (sortBy === "date" || sortBy === "newest") {
        sort = [{ createdAt: "desc" }];
      } else {
        // default: relevance if query exists, otherwise newest
        sort = q
          ? [{ _score: "desc" }, { createdAt: "desc" }]
          : [{ createdAt: "desc" }];
      }

      const response = await client.post(`/${indexName}/_search`, {
        from,
        size,
        sort,
        query: {
          bool: {
            must: must.length > 0 ? must : [{ match_all: {} }],
            filter
          }
        },
        aggs: {
          categories: {
            terms: {
              field: "category",
              size: 50
            }
          }
        }
      });

      const hits = response.data?.hits?.hits || [];
      const total = response.data?.hits?.total?.value || 0;
      const products = hits.map((hit) => hit._source);

      // Extract facets
      const categoryBuckets = response.data?.aggregations?.categories?.buckets || [];
      const facets = {
        categories: categoryBuckets.map((b) => ({
          key: b.key,
          count: b.doc_count
        }))
      };

      return {
        products,
        total,
        facets
      };
    },

    async fetchProductsByIds(ids) {
      if (!ids || ids.length === 0) {
        return [];
      }

      try {
        const response = await client.post(`/${indexName}/_search`, {
          size: ids.length,
          query: {
            ids: {
              values: ids
            }
          }
        });

        const hits = response.data?.hits?.hits || [];
        return hits.map((hit) => hit._source);
      } catch (error) {
        logger?.error?.({
          event: "search.fetch_by_ids.failed",
          message: error.message
        });
        return [];
      }
    }
  };
}
