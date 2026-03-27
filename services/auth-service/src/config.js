import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4001),
    SERVICE_NAME: z.string().default("auth-service"),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    JWT_ISSUER: z.string().default("auth-service"),
    RABBITMQ_URL: z.string().min(1),
    NODE_ENV: z.string().default("development")
  })
);
