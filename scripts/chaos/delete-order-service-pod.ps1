param(
  [string]$Namespace = "microservices-ecommerce"
)

$pod = kubectl get pods -n $Namespace -l app.kubernetes.io/name=order-service -o jsonpath='{.items[0].metadata.name}'

if (-not $pod) {
  Write-Error "No order-service pod found in namespace '$Namespace'."
  exit 1
}

Write-Host "Deleting pod $pod in namespace $Namespace"
kubectl delete pod $pod -n $Namespace --wait=false
