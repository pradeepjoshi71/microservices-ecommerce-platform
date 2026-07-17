import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4025),
    SERVICE_NAME: z.string().default("embedding-service"),
    DATABASE_URL: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    JWT_SECRET: z.string().min(8)
  })
);
