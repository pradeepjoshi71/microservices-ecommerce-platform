import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4019),
    SERVICE_NAME: z.string().default("review-service"),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    PRODUCT_ADMIN_KEY: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(1),
    ORDER_SERVICE_URL: z.string().url().default("http://order-service:4004"),
    NODE_ENV: z.string().default("development")
  })
);
