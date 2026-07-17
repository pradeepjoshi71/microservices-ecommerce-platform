import { loadConfig, z } from "@msep/shared";

const configSchema = z.object({
  PORT: z.coerce.number().default(3025),
  SERVICE_NAME: z.string().default("reconciliation-service"),
  DATABASE_URL: z.string().default("postgres://postgres:postgres@localhost:5432/reconciliation_db"),
  INTERNAL_SERVICE_TOKEN: z.string().default("internal-token-placeholder"),
  PRODUCT_ADMIN_KEY: z.string().default("admin-secret-key"),
  ORDER_SERVICE_URL: z.string().default("http://localhost:3003"),
  PAYMENT_SERVICE_URL: z.string().default("http://localhost:3004"),
  AUDIT_SERVICE_URL: z.string().default("http://localhost:3006")
});

export const config = loadConfig(configSchema);
