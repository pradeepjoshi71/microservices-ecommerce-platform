import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4017),
    SERVICE_NAME: z.string().default("commission-service"),
    DATABASE_URL: z.string().min(1),
    PRODUCT_ADMIN_KEY: z.string().min(1),
    NODE_ENV: z.string().default("development")
  })
);
