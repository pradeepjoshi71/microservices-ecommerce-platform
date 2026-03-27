# Disaster Recovery

## Overview
The repo now includes a Velero-style starter for backup scheduling and restore-oriented operations.

Files:
- `infra/dr/velero/install/values.yaml`
- `infra/dr/velero/schedules/platform-backup-schedule.yaml`
- `docs/runbooks/backup-and-restore.md`

## DR posture
- Control plane and workloads: GitOps-driven recreation from Git and Terraform
- Persistent data: PostgreSQL PVC snapshots plus logical dumps
- Object storage: versioned S3 media bucket and artifact bucket
- Namespace recovery: Velero backup schedules for `microservices-ecommerce`

## Install and schedule
```bash
helm repo add vmware-tanzu https://vmware-tanzu.github.io/helm-charts
helm repo update
helm upgrade --install velero vmware-tanzu/velero -n velero --create-namespace -f infra/dr/velero/install/values.yaml
kubectl apply -f infra/dr/velero/schedules/platform-backup-schedule.yaml
```

## RPO and RTO guidance
- Dev: RPO 24h, RTO 4h
- Staging: RPO 12h, RTO 2h
- Prod simulation: RPO 4h, RTO 1h

## Restore check
```bash
velero backup get
velero restore create --from-backup microservices-ecommerce-daily-<timestamp>
```
