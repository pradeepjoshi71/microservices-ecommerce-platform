import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4012),
    SERVICE_NAME: z.string().default("seller-service"),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    INTERNAL_SERVICE_TOKEN: z.string().min(1),
    PRODUCT_ADMIN_KEY: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
    AUDIT_SERVICE_URL: z.string().url().default("http://audit-service:4009"),
    NODE_ENV: z.string().default("development")
  })
);
