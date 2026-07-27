import { Counter } from "prom-client";

let requestsCounter = null;
let tokensCounter = null;
let costCounter = null;

export function initializeAiMetrics(registry) {
  if (!registry) return null;

  if (!requestsCounter) {
    requestsCounter = new Counter({
      name: "ai_gateway_requests_total",
      help: "Total AI Gateway requests handled per service type and tenant",
      labelNames: ["service_type", "tenant_id", "status"],
      registers: [registry]
    });
  }

  if (!tokensCounter) {
    tokensCounter = new Counter({
      name: "ai_gateway_tokens_total",
      help: "Total AI tokens consumed per service type, token type, and tenant",
      labelNames: ["service_type", "token_type", "tenant_id"],
      registers: [registry]
    });
  }

  if (!costCounter) {
    costCounter = new Counter({
      name: "ai_gateway_cost_usd_total",
      help: "Total estimated AI cost in USD breakdown per service type and tenant",
      labelNames: ["service_type", "tenant_id"],
      registers: [registry]
    });
  }

  return { requestsCounter, tokensCounter, costCounter };
}

export function recordAiCostMetrics({
  serviceType,
  tenantId = "00000000-0000-0000-0000-000000000000",
  promptTokens = 0,
  completionTokens = 0,
  totalTokens = 0,
  costUsd = 0.0001,
  status = "success",
  registry
}) {
  if (registry) {
    initializeAiMetrics(registry);
  }

  if (requestsCounter) {
    requestsCounter.labels(serviceType, tenantId, status).inc(1);
  }

  if (tokensCounter) {
    if (promptTokens > 0) tokensCounter.labels(serviceType, "prompt", tenantId).inc(promptTokens);
    if (completionTokens > 0) tokensCounter.labels(serviceType, "completion", tenantId).inc(completionTokens);
    if (totalTokens > 0) tokensCounter.labels(serviceType, "total", tenantId).inc(totalTokens);
  }

  if (costCounter && costUsd > 0) {
    costCounter.labels(serviceType, tenantId).inc(costUsd);
  }
}

export function resetMetricsForTest() {
  requestsCounter = null;
  tokensCounter = null;
  costCounter = null;
}
