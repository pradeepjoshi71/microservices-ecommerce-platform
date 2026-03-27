import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4007),
    SERVICE_NAME: z.string().default("notification-service"),
    RABBITMQ_URL: z.string().min(1)
  })
);
