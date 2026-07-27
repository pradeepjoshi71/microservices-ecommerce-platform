import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4024),
    SERVICE_NAME: z.string().default("ai-gateway"),
    REDIS_URL: z.string().min(1),
    INTERNAL_SERVICE_TOKEN: z.string().min(8),
    JWT_SECRET: z.string().min(8),
    RATE_LIMIT_AI_PER_MINUTE: z.coerce.number().default(5),
    GUARDRAILS_SERVICE_URL: z.string().default("http://guardrails-service:3029"),
    ASSISTANT_SERVICE_URL: z.string().default("http://assistant-service:3031"),
    UNLEASH_URL: z.string().optional().default("http://unleash.unleash.svc.cluster.local:4242/api"),
    UNLEASH_API_TOKEN: z.string().optional(),
    UNLEASH_APP_NAME: z.string().default("ai-gateway")
  })
);
