import axios from "axios";
import { getCorrelationId } from "./correlation.js";

export function createServiceClient({ baseURL, headers = {} }) {
  const client = axios.create({
    baseURL,
    timeout: Number(process.env.HTTP_TIMEOUT_MS || 3000),
    headers
  });

  client.interceptors.request.use((config) => {
    config.headers["x-correlation-id"] = getCorrelationId() || config.headers["x-correlation-id"];
    return config;
  });

  return client;
}
