import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4015),
    SERVICE_NAME: z.string().default("coupon-service"),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().url().default("redis://localhost:6379"),
    PRODUCT_ADMIN_KEY: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    NODE_ENV: z.string().default("development")
  })
);
