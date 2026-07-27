export const config = {
  SERVICE_NAME: process.env.SERVICE_NAME || "fraud-detection-service",
  PORT: process.env.PORT || 3033,
  INTERNAL_SERVICE_TOKEN: process.env.INTERNAL_SERVICE_TOKEN || "internal-shared-token",
  DATABASE_URL: process.env.FRAUD_DATABASE_URL || process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/fraud_db"
};
