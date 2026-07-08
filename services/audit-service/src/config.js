import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4009),
    SERVICE_NAME: z.string().default("audit-service"),
    DATABASE_URL: z.string().min(1),
    NODE_ENV: z.string().default("development")
  })
);
