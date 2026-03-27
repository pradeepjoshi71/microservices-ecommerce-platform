#!/usr/bin/env sh
set -eu

BACKUP_FILE="${1:-}"

if [ -z "${BACKUP_FILE}" ]; then
  echo "Usage: ./scripts/backup/postgres-restore.sh <backup-file.sql>"
  exit 1
fi

cat "${BACKUP_FILE}" | docker compose exec -T postgres psql -U postgres

echo "Restore completed from ${BACKUP_FILE}"
