import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4004),
    SERVICE_NAME: z.string().default("order-service"),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    RABBITMQ_URL: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    CART_SERVICE_URL: z.string().url(),
    PAYMENT_SERVICE_URL: z.string().url(),
    INVENTORY_SERVICE_URL: z.string().url(),
    COUPON_SERVICE_URL: z.string().url().default("http://localhost:3002"),
    LOYALTY_SERVICE_URL: z.string().url().default("http://localhost:3007"),
    WALLET_SERVICE_URL: z.string().url().default("http://localhost:3009"),
    NEW_SAGA_ENABLED: z.coerce.boolean().default(false)
  })
);
