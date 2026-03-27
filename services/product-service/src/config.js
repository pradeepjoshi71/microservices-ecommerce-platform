import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4002),
    SERVICE_NAME: z.string().default("product-service"),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    PRODUCT_ADMIN_KEY: z.string().min(8),
    RABBITMQ_URL: z.string().min(1),
    SEARCH_BACKEND: z.enum(["postgres", "opensearch"]).default("postgres"),
    OPENSEARCH_URL: z.string().url().optional(),
    OPENSEARCH_INDEX: z.string().default("products"),
    OPENSEARCH_USERNAME: z.string().optional(),
    OPENSEARCH_PASSWORD: z.string().optional(),
    MEDIA_CDN_BASE_URL: z.string().url().optional(),
    UNLEASH_URL: z.string().url().optional(),
    UNLEASH_API_TOKEN: z.string().optional(),
    UNLEASH_APP_NAME: z.string().default("product-service"),
    UNLEASH_INSTANCE_ID: z.string().default("product-service-local"),
    FEATURE_PRODUCT_SEARCH_V2: z.coerce.boolean().default(false)
  })
);
