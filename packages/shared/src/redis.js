import { createClient } from "redis";

export async function createRedisConnection(url) {
  const client = createClient({ url });
  client.on("error", (error) => {
    console.error("Redis error", error);
  });
  await client.connect();
  return client;
}
