# Backup And Restore Runbook

## Objectives
- Preserve PostgreSQL data for auth, product, order, and inventory domains.
- Keep backup mechanics simple enough for a solo portfolio deployment.
- Show the migration path toward managed snapshots and point-in-time recovery.

## Local or self-managed backup
1. Start the stack: `docker compose up -d postgres`
2. Run: `./scripts/backup/postgres-backup.sh`
3. Store the SQL dump in `artifacts/backups/` or upload to the Terraform-managed S3 bucket.

## Restore
1. Ensure the target PostgreSQL instance is reachable and the app is paused.
2. Run: `./scripts/backup/postgres-restore.sh ./artifacts/backups/postgres-<timestamp>.sql`
3. Re-run smoke tests: `node scripts/smoke-tests/api-smoke.mjs`

## Kubernetes notes
- For real cluster recovery, snapshot the persistent volume or use managed RDS snapshots.
- Keep logical dumps for application-level rollback tests.
- Restore into a staging namespace before promoting back to production.

## AWS-oriented next step
- Replace the in-cluster PostgreSQL demo with Amazon RDS PostgreSQL.
- Use automated snapshots, cross-region retention, and S3 export for long-term archival.
