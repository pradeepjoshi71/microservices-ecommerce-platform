import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4020),
    SERVICE_NAME: z.string().default("loyalty-service"),
    DATABASE_URL: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    PRODUCT_ADMIN_KEY: z.string().min(1),
    NODE_ENV: z.string().default("development")
  })
);
