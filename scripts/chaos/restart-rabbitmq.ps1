param(
  [string]$Namespace = "microservices-ecommerce",
  [int]$OutageSeconds = 30
)

Write-Host "Scaling rabbitmq down in namespace $Namespace"
kubectl scale deployment rabbitmq -n $Namespace --replicas=0
Start-Sleep -Seconds $OutageSeconds
Write-Host "Scaling rabbitmq back up in namespace $Namespace"
kubectl scale deployment rabbitmq -n $Namespace --replicas=1
