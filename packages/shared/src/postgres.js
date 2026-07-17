import pg from "pg";

import { activeConnections } from "./health.js";

const { Pool } = pg;

export function createPgPool({ connectionString, max = 10, idleTimeoutMillis = 30000 }) {
  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis
  });
  activeConnections.postgres.push(pool);
  return pool;
}
