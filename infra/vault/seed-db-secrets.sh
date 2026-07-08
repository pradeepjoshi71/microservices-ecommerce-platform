#!/usr/bin/env bash
/**
 * @file seed-db-secrets.sh
 * @description Seeds the local development Vault instance with PostgreSQL connection strings
 * for the microservices. Relies on runtime environment or defaults.
 */

set -euo pipefail

# Ensure vault CLI is authenticated and accessible
if ! vault status >/dev/null 2>&1; then
  echo "Error: Vault is not running or unauthenticated. Ensure VAULT_ADDR and VAULT_TOKEN are set." >&2
  exit 1
fi

# Load variables from root .env if present
ROOT_ENV="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/.env"
if [ -f "$ROOT_ENV" ]; then
  echo "Sourcing variables from ${ROOT_ENV}..."
  # Temporarily disable pipefail to ignore comment lines
  set +a
  source "$ROOT_ENV"
  set -a
fi

DB_USER="${POSTGRES_USER:-postgres}"
DB_PASSWORD="${POSTGRES_PASSWORD:-postgres}"
DB_HOST="${POSTGRES_HOST:-postgres}"
DB_PORT="${POSTGRES_PORT:-5432}"

echo "Seeding Development DB secrets into Vault..."

# 1. auth-service
vault kv put secret/msep/auth-service/dev \
    DATABASE_URL="postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/auth_db"

# 2. product-service
vault kv put secret/msep/product-service/dev \
    DATABASE_URL="postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/catalog_db"

# 3. order-service
vault kv put secret/msep/order-service/dev \
    DATABASE_URL="postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/order_db"

# 4. inventory-service
vault kv put secret/msep/inventory-service/dev \
    DATABASE_URL="postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT}/inventory_db"

echo "Vault database secrets seeding complete!"
