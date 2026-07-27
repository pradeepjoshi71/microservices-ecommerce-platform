export const config = {
  SERVICE_NAME: process.env.SERVICE_NAME || "assistant-service",
  PORT: process.env.PORT || 3031,
  INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN || "internal-shared-token",
  DATABASE_URL: process.env.ASSISTANT_DATABASE_URL || process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/assistant_db",
  EMBEDDING_SERVICE_URL: process.env.EMBEDDING_SERVICE_URL || "http://embedding-service:4025",
  PRODUCT_SERVICE_URL: process.env.PRODUCT_SERVICE_URL || "http://product-service:4002",
  PROMPT_SERVICE_URL: process.env.PROMPT_SERVICE_URL || "http://prompt-management-service:3028"
};
