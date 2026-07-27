export const config = {
  port: process.env.PORT || 3028,
  databaseUrl: process.env.PROMPT_DATABASE_URL || process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/prompt_db",
  jwtSecret: process.env.JWT_SECRET || "supersecretkey123"
};
