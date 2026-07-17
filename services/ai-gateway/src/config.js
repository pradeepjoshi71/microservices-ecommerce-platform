import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4024),
    SERVICE_NAME: z.string().default("ai-gateway"),
    REDIS_URL: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    JWT_SECRET: z.string().min(8),
    RATE_LIMIT_AI_PER_MINUTE: z.coerce.number().default(5)
  })
);
