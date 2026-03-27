import pg from "pg";

const { Pool } = pg;

export function createPgPool({ connectionString, max = 10, idleTimeoutMillis = 30000 }) {
  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis
  });
}
