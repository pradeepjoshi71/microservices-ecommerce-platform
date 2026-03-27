$source = "infra/gateway/kong/kong.yml"
$targets = @(
  "infra/k8s/base/platform/kong.yml",
  "infra/helm/microservices-ecommerce-platform/files/kong.yml"
)

if (-not (Test-Path $source)) {
  throw "Gateway source config not found: $source"
}

foreach ($target in $targets) {
  Copy-Item $source $target -Force
  Write-Host "Synced $source -> $target"
}
