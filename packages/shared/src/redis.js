import { createClient } from "redis";

import { activeConnections } from "./health.js";

export async function createRedisConnection(url) {
  const client = createClient({ url });
  client.on("error", (error) => {
    console.error("Redis error", error);
  });
  await client.connect();
  activeConnections.redis.push(client);
  return client;
}
