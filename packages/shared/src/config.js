import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Load .env from workspace root
try {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (dir !== path.parse(dir).root) {
    const envPath = path.join(dir, ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf8");
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith("#")) {
          const firstEquals = trimmed.indexOf("=");
          if (firstEquals !== -1) {
            const key = trimmed.substring(0, firstEquals).trim();
            const value = trimmed.substring(firstEquals + 1).trim();
            // Only set if value is not empty, to satisfy optional validation in Zod
            if (value !== "") {
              if (process.env[key] === undefined) {
                process.env[key] = value;
              }
            }
          }
        }
      }
      break;
    }
    dir = path.dirname(dir);
  }
} catch (e) {
  // Ignore
}

// Dynamically construct DATABASE_URL for service workspaces when running locally
try {
  const serviceDirName = path.basename(process.cwd());
  if (!process.env.DATABASE_URL) {
    const dbUser = process.env.POSTGRES_USER || "postgres";
    const dbPass = process.env.POSTGRES_PASSWORD || "postgres";
    const dbHost = process.env.POSTGRES_HOST || "localhost";
    const dbPort = process.env.POSTGRES_PORT || "5432";
    
    let dbName;
    if (serviceDirName === "auth-service") {
      dbName = process.env.AUTH_DB_NAME || "auth_db";
    } else if (serviceDirName === "product-service") {
      dbName = process.env.PRODUCT_DB_NAME || "catalog_db";
    } else if (serviceDirName === "order-service") {
      dbName = process.env.ORDER_DB_NAME || "order_db";
    } else if (serviceDirName === "inventory-service") {
      dbName = process.env.INVENTORY_DB_NAME || "inventory_db";
    }
    
    if (dbName) {
      process.env.DATABASE_URL = `postgres://${dbUser}:${dbPass}@${dbHost}:${dbPort}/${dbName}`;
    }
  }
} catch (e) {
  // Ignore
}

export function loadConfig(schema, source = process.env) {
  return schema.parse(source);
}

export { z };
