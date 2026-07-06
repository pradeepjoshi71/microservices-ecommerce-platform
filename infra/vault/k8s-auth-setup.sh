#!/usr/bin/env bash
/**
 * @file k8s-auth-setup.sh
 * @description Configures Vault's Kubernetes authentication backend, uploads policies,
 * and binds Kubernetes ServiceAccounts to respective Vault policies/roles.
 */

set -euo pipefail

# Ensure vault CLI is authenticated and accessible
if ! vault status >/dev/null 2>&1; then
  echo "Error: Vault is not running or unauthenticated. Ensure VAULT_ADDR and VAULT_TOKEN are set." >&2
  exit 1
fi

echo "Initializing Vault Secrets Engine..."
# Enable KV-v2 Secrets Engine at secret/ path if not already enabled
vault secrets enable -path=secret kv-v2 || true

echo "Applying Vault Service Policies..."
# Write policies for each service
SERVICES=(
  "auth-service"
  "product-service"
  "cart-service"
  "order-service"
  "inventory-service"
  "payment-service"
  "notification-service"
)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

for service in "${SERVICES[@]}"; do
  policy_path="${SCRIPT_DIR}/policies/${service}.hcl"
  if [ -f "$policy_path" ]; then
    echo "Writing policy for ${service}..."
    vault policy write "${service}" "$policy_path"
  else
    echo "Warning: Policy file ${policy_path} not found. Skipping." >&2
  fi
done

echo "Configuring Kubernetes Authentication Backend..."
# Enable K8s Auth Backend
vault auth enable kubernetes || true

# Configure K8s Auth Backend using the local token and K8s API host
# Note: When running inside the Kubernetes cluster, Vault retrieves the host and CA certs
# automatically. In administrative setups, we use the local kubectl config context.
K8S_HOST=$(kubectl config view --raw --minify --flatten -o jsonpath='{.clusters[].cluster.server}')

# Extract token and CA certificate of the Vault service account from the cluster
# (or configure Vault to use local cluster credentials directly)
vault write auth/kubernetes/config \
    kubernetes_host="${K8S_HOST}"

echo "Creating Kubernetes Auth Roles..."
# Bind each service's ServiceAccount (namespace: microservices-ecommerce) to its policy
for service in "${SERVICES[@]}"; do
  echo "Binding ServiceAccount '${service}' to role/policy..."
  vault write "auth/kubernetes/role/${service}" \
      bound_service_account_names="${service}" \
      bound_service_account_namespaces="microservices-ecommerce" \
      policies="${service}" \
      ttl="24h"
done

echo "Vault Kubernetes Authentication Setup Complete!"
