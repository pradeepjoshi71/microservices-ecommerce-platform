export const config = {
  SERVICE_NAME: process.env.SERVICE_NAME || "ai-eval-service",
  PORT: process.env.PORT || 3032,
  INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN || "internal-shared-token",
  DATABASE_URL: process.env.EVAL_DATABASE_URL || process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/eval_db",
  AI_GATEWAY_URL: process.env.AI_GATEWAY_URL || "http://ai-gateway:4024",
  GUARDRAILS_SERVICE_URL: process.env.GUARDRAILS_SERVICE_URL || "http://guardrails-service:3029",
  PROMPT_SERVICE_URL: process.env.PROMPT_SERVICE_URL || "http://prompt-management-service:3028",
  ASSISTANT_SERVICE_URL: process.env.ASSISTANT_SERVICE_URL || "http://assistant-service:3031"
};
