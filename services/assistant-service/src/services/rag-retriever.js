import { createServiceClient } from "@msep/shared";
import { config } from "../config.js";

const embeddingClient = createServiceClient({
  baseURL: config.EMBEDDING_SERVICE_URL || "http://embedding-service:4025"
});

const productClient = createServiceClient({
  baseURL: config.PRODUCT_SERVICE_URL || "http://product-service:4002"
});

export async function retrieveGroundingProducts(queryText, tenantId, options = {}) {
  const limit = options.limit || 5;

  let searchResults = [];

  try {
    const res = await embeddingClient.post(
      "/embeddings/vector-search",
      {
        text: queryText,
        tenantId,
        limit
      },
      {
        headers: {
          "x-tenant-id": tenantId,
          "x-internal-token": config.INTERNAL_SERVICE_TOKEN
        }
      }
    );

    if (res.data && Array.isArray(res.data.results)) {
      searchResults = res.data.results;
    }
  } catch (err) {
    if (options.mockVectorSearch) {
      searchResults = options.mockVectorSearch(queryText, tenantId, limit);
    }
  }

  // Fetch product catalog details for candidates
  const products = [];
  for (const item of searchResults) {
    const productId = item.productId || item.id;
    let productDetails = null;

    try {
      const prodRes = await productClient.get(`/products/${productId}`, {
        headers: {
          "x-tenant-id": tenantId,
          "x-internal-token": config.INTERNAL_SERVICE_TOKEN
        }
      });
      productDetails = prodRes.data;
    } catch (err) {
      if (options.mockProductFetch) {
        productDetails = options.mockProductFetch(productId, tenantId);
      }
    }

    if (productDetails && (productDetails.tenant_id === tenantId || productDetails.tenantId === tenantId || !productDetails.tenantId)) {
      products.push({
        id: productId,
        name: productDetails.name || item.name || "Product Item",
        description: productDetails.description || item.description || "",
        price: productDetails.price !== undefined ? productDetails.price : (item.price || 0),
        category: productDetails.category || item.category || "General",
        score: item.score || 0.85,
        tenantId
      });
    }
  }

  // Format grounding context string for LLM prompt injection
  const groundingLines = products.map(
    (p, i) => `${i + 1}. ${p.name} ($${p.price}) - ${p.description}`
  );
  const groundingText = groundingLines.length > 0
    ? `Grounding Context Products:\n${groundingLines.join("\n")}`
    : "No grounding products found.";

  return {
    query: queryText,
    tenantId,
    products,
    groundingText
  };
}
