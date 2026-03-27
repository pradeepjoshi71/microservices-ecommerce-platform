import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(8080),
    SERVICE_NAME: z.string().default("edge-service"),
    REDIS_URL: z.string().min(1).default("redis://redis:6379"),
    AUTH_SERVICE_URL: z.string().url(),
    PRODUCT_SERVICE_URL: z.string().url(),
    CART_SERVICE_URL: z.string().url(),
    ORDER_SERVICE_URL: z.string().url(),
    INVENTORY_SERVICE_URL: z.string().url(),
    NOTIFICATION_SERVICE_URL: z.string().url().default("http://notification-service:4007"),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().default(120)
  })
);
