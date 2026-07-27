import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";

const root = process.cwd();
const services = [
  {
    migrations: "services/auth-service/migrations",
    connectionString:
      process.env.AUTH_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/auth_db"
  },
  {
    migrations: "services/product-service/migrations",
    connectionString:
      process.env.PRODUCT_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/catalog_db"
  },
  {
    migrations: "services/order-service/migrations",
    connectionString:
      process.env.ORDER_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/order_db"
  },
  {
    migrations: "services/inventory-service/migrations",
    connectionString:
      process.env.INVENTORY_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/inventory_db"
  },
  {
    migrations: "services/tenant-service/src/db/migrations",
    connectionString:
      process.env.TENANT_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/tenant_db"
  },
  {
    migrations: "services/audit-service/src/db/migrations",
    connectionString:
      process.env.AUDIT_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/audit_db"
  },
  {
    migrations: "services/coupon-service/migrations",
    connectionString:
      process.env.COUPON_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/coupon_db"
  },
  {
    migrations: "services/wallet-service/migrations",
    connectionString:
      process.env.WALLET_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/wallet_db"
  },
  {
    migrations: "services/loyalty-service/migrations",
    connectionString:
      process.env.LOYALTY_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/loyalty_db"
  },
  {
    migrations: "services/reconciliation-service/src/db/migrations",
    connectionString:
      process.env.RECONCILIATION_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/reconciliation_db"
  },
  {
    migrations: "services/returns-service/src/db/migrations",
    connectionString:
      process.env.RETURNS_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/returns_db"
  },
  {
    migrations: "services/embedding-service/src/db/migrations",
    connectionString:
      process.env.EMBEDDING_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/embedding_db"
  },
  {
    migrations: "services/recommendation-service/src/db/migrations",
    connectionString:
      process.env.RECOMMENDATION_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/recommendation_db"
  },
  {
    migrations: "services/prompt-management-service/migrations",
    connectionString:
      process.env.PROMPT_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/prompt_db"
  },
  {
    migrations: "services/assistant-service/migrations",
    connectionString:
      process.env.ASSISTANT_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/assistant_db"
  },
  {
    migrations: "services/ai-eval-service/migrations",
    connectionString:
      process.env.EVAL_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/eval_db"
  },
  {
    migrations: "services/fraud-detection-service/migrations",
    connectionString:
      process.env.FRAUD_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/fraud_db"
  }
];

function runMigration(migrations, connectionString) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        path.join(root, "scripts/migrations/run-service.mjs"),
        path.join(root, migrations),
        connectionString
      ],
      { stdio: "inherit" }
    );

    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`Migration failed for ${migrations} with code ${code}`));
    });
  });
}

for (const service of services) {
  await runMigration(service.migrations, service.connectionString);
}
