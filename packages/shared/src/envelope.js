import { randomUUID } from "node:crypto";
import { z } from "zod";

export const EventEnvelopeSchema = z.object({
  id: z.string().uuid().default(() => randomUUID()),
  specversion: z.string().default("1.0"),
  type: z.string().min(1),
  source: z.string().min(1),
  time: z.string().datetime().default(() => new Date().toISOString()),
  data: z.record(z.any()),
  datacontenttype: z.string().default("application/json"),
  tenantId: z.string().uuid().default("00000000-0000-0000-0000-000000000000"),
  correlationId: z.string().uuid().optional()
});

export function validateEventEnvelope(event) {
  return EventEnvelopeSchema.parse(event);
}
