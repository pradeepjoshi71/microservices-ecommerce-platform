import { validateEventEnvelope } from "./envelope.js";

/**
 * Transactional Outbox Pattern — Shared Utilities
 *
 * Usage:
 *   1. Copy OUTBOX_TABLE_SQL into a service migration file.
 *   2. Call createOutboxWriter(pool, aggregateType) once at startup.
 *   3. Inside any business transaction: await writer.write(client, { ... })
 *      The INSERT participates in the same BEGIN/COMMIT as the business write.
 */

/**
 * Migration SQL template — paste into your service's migrations directory.
 * The relay (event-store-service) polls this table and publishes to RabbitMQ.
 */
export const OUTBOX_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS outbox_events (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT        NOT NULL,
  aggregate_id   TEXT        NOT NULL,
  event_type     TEXT        NOT NULL,
  payload        JSONB       NOT NULL DEFAULT '{}',
  tenant_id      UUID        NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  published      BOOLEAN     NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_outbox_unpublished ON outbox_events (published, created_at)
  WHERE published = false;
CREATE INDEX IF NOT EXISTS idx_outbox_tenant      ON outbox_events (tenant_id);
`;

/**
 * Creates an outbox writer bound to a given aggregate type.
 *
 * @param {import('pg').Pool} pool  - Postgres pool (used only to validate connection at startup)
 * @param {string} aggregateType    - e.g. "wallet", "order", "seller"
 * @returns {{ write: function }}
 */
export function createOutboxWriter(pool, aggregateType) {
  if (!pool) throw new Error("createOutboxWriter: pool is required");
  if (!aggregateType) throw new Error("createOutboxWriter: aggregateType is required");

  return {
    /**
     * Writes an outbox event using an existing DB client (participates in caller's transaction).
     *
     * @param {import('pg').PoolClient} client  - Must be inside an active BEGIN/COMMIT block
     * @param {{ aggregateId: string, eventType: string, payload: object, tenantId?: string }} opts
     */
    async write(client, { aggregateId, eventType, payload = {}, tenantId = "00000000-0000-0000-0000-000000000000", source, correlationId }) {
      if (!client) throw new Error("outbox.write: client is required");
      if (!aggregateId) throw new Error("outbox.write: aggregateId is required");
      if (!eventType) throw new Error("outbox.write: eventType is required");

      const envelope = {
        type: eventType,
        source: source || aggregateType,
        tenantId,
        correlationId,
        data: payload
      };

      const validated = validateEventEnvelope(envelope);

      await client.query(
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, tenant_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [aggregateType, String(aggregateId), eventType, JSON.stringify(validated), tenantId]
      );
    }
  };
}
