export const config = {
  SERVICE_NAME: process.env.SERVICE_NAME || "guardrails-service",
  PORT: process.env.PORT || 3029,
  JWT_SECRET: process.env.JWT_SECRET || "supersecretkey123"
};
