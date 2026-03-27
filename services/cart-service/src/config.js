import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4003),
    SERVICE_NAME: z.string().default("cart-service"),
    REDIS_URL: z.string().min(1),
    PRODUCT_SERVICE_URL: z.string().url(),
    JWT_SECRET: z.string().min(16),
    INTERNAL_SERVICE_TOKEN: z.string().min(8)
  })
);
