import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4018),
    SERVICE_NAME: z.string().default("wishlist-service"),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    PRODUCT_ADMIN_KEY: z.string().min(1),
    NODE_ENV: z.string().default("development")
  })
);
