import { createServiceClient } from "@msep/shared";

function toSearchDocument(product) {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    category: product.category,
    price: Number(product.price),
    currency: product.currency,
    imageUrl: product.imageUrl,
    status: product.status,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt
  };
}

export function createProductSearchClient({
  endpoint,
  indexName,
  username,
  password,
  logger
}) {
  if (!endpoint) {
    return {
      enabled: false,
      async ensureIndex() {},
      async indexProduct() {},
      async searchProducts() {
        return [];
      }
    };
  }

  const headers = {};

  if (username && password) {
    headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  }

  const client = createServiceClient({
    baseURL: endpoint,
    headers
  });

  return {
    enabled: true,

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
        params: {
          refresh: "wait_for"
        }
      });
    },

    async searchProducts({ searchTerm, category }) {
      const must = [];
      const filter = [{ term: { status: "active" } }];

      if (searchTerm) {
        must.push({
          multi_match: {
            query: searchTerm,
            fields: ["name^3", "description", "category", "sku"]
          }
        });
      }

      if (category) {
        filter.push({
          term: { category }
        });
      }

      const response = await client.post(`/${indexName}/_search`, {
        size: 25,
        sort: searchTerm
          ? [{ _score: "desc" }, { updatedAt: "desc" }]
          : [{ updatedAt: "desc" }],
        query: {
          bool: {
            must: must.length > 0 ? must : [{ match_all: {} }],
            filter
          }
        }
      });

      return (response.data?.hits?.hits || []).map((hit) => hit._source);
    }
  };
}
