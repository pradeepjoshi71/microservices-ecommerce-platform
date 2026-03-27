import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4002),
    SERVICE_NAME: z.string().default("product-service"),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    PRODUCT_ADMIN_KEY: z.string().min(8),
    RABBITMQ_URL: z.string().min(1)
  })
);
