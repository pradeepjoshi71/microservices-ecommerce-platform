$baseUrl = $env:API_BASE_URL

if (-not $baseUrl) {
  $baseUrl = "http://localhost:8000/api/v1"
}

$timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$email = "gateway-test-$timestamp@example.com"
$headers = @{
  "Content-Type" = "application/json"
}

Write-Host "1. Public signup through Kong"
$signup = Invoke-RestMethod -Method Post -Uri "$baseUrl/auth/signup" -Headers $headers -Body (@{
  email = $email
  password = "portfolio123"
  fullName = "Gateway Test"
} | ConvertTo-Json)
$token = $signup.token

Write-Host "2. Public catalog route"
Invoke-RestMethod -Method Get -Uri "$baseUrl/products"

Write-Host "3. Protected cart route with JWT"
Invoke-RestMethod -Method Get -Uri "$baseUrl/cart" -Headers @{
  Authorization = "Bearer $token"
}

Write-Host "4. Protected order route with JWT"
Invoke-RestMethod -Method Get -Uri "$baseUrl/orders" -Headers @{
  Authorization = "Bearer $token"
}

Write-Host "5. Unauthorized cart request should fail"
try {
  Invoke-RestMethod -Method Get -Uri "$baseUrl/cart"
} catch {
  Write-Host $_.Exception.Message
}
