import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4026),
    SERVICE_NAME: z.string().default("recommendation-service"),
    DATABASE_URL: z.string().min(1),
    EMBEDDING_SERVICE_URL: z.string().url().default("http://localhost:4025"),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    JWT_SECRET: z.string().min(8)
  })
);
