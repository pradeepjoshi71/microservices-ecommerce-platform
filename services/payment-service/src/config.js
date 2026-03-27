import { loadConfig, z } from "@msep/shared";

export const config = loadConfig(
  z.object({
    PORT: z.coerce.number().default(4006),
    SERVICE_NAME: z.string().default("payment-service"),
    INTERNAL_SERVICE_TOKEN: z.string().min(8)
  })
);
