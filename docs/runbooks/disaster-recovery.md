# Disaster Recovery Runbook

## Trigger conditions
- EKS cluster loss
- namespace corruption
- accidental database deletion
- regional outage simulation

## Recovery sequence
1. Recreate or validate core AWS infrastructure with Terraform.
2. Restore EKS access and foundational add-ons.
3. Restore namespace resources with Argo CD sync or Velero restore.
4. Restore PostgreSQL from logical dump or snapshot-backed volume recovery.
5. Validate RabbitMQ, Redis, Kong, and product media access.
6. Run smoke tests and a controlled checkout load test.

## Core commands
```bash
terraform -chdir=infra/terraform apply -var-file=environments/prod/terraform.tfvars
kubectl apply -f infra/argocd/root-application.yaml
velero restore create --from-backup <backup-name>
node scripts/smoke-tests/api-smoke.mjs
```

## Success criteria
- `frontend` and `kong-gateway` healthy
- authentication and checkout flows working
- product images served through the CDN path
- queue consumers draining normally
