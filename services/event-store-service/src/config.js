import { loadConfig, z } from "@msep/shared";

const baseConfig = loadConfig(
  z.object({
    SERVICE_NAME: z.string().default("event-store-service"),
    RABBITMQ_URL: z.string().min(1),
    POLL_INTERVAL_MS: z.coerce.number().default(500),
    BATCH_SIZE: z.coerce.number().default(50)
  })
);

// Find all env variables starting with DATABASE_URL_
const dbSources = {};
for (const [key, value] of Object.entries(process.env)) {
  if (key.startsWith("DATABASE_URL_") && value) {
    const serviceName = key.replace("DATABASE_URL_", "").toLowerCase();
    dbSources[serviceName] = value;
  }
}

export const config = {
  ...baseConfig,
  dbSources
};
