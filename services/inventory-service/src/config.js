import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4005),
    SERVICE_NAME: z.string().default("inventory-service"),
    DATABASE_URL: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    PRODUCT_ADMIN_KEY: z.string().min(8)
  })
);
