import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4008),
    SERVICE_NAME: z.string().default("tenant-service"),
    DATABASE_URL: z.string().min(1),
    AUDIT_SERVICE_URL: z.string().default("http://localhost:4009"),
    NODE_ENV: z.string().default("development")
  })
);
