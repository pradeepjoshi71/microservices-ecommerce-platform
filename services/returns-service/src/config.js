import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4022),
    SERVICE_NAME: z.string().default("returns-service"),
    DATABASE_URL: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    JWT_SECRET: z.string().min(8),
    ORDER_SERVICE_URL: z.string().default("http://localhost:4004"),
    PAYMENT_SERVICE_URL: z.string().default("http://localhost:4006"),
    COMMISSION_SERVICE_URL: z.string().default("http://localhost:4017"),
    INVENTORY_SERVICE_URL: z.string().default("http://localhost:4005")
  })
);
