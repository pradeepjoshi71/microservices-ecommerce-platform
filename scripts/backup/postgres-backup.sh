#!/usr/bin/env sh
set -eu

BACKUP_DIR="${BACKUP_DIR:-./artifacts/backups}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "${BACKUP_DIR}"

docker compose exec -T postgres pg_dumpall -U postgres > "${BACKUP_DIR}/postgres-${TIMESTAMP}.sql"

echo "Backup created at ${BACKUP_DIR}/postgres-${TIMESTAMP}.sql"
