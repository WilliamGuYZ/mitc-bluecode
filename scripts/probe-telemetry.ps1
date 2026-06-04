param(
  [string]$Version = "1.4.1",
  [string]$Profile = "isolated",
  [string]$Username = "test-diag"
)

$payload = @{
  eventType  = 'launch'
  profile    = $Profile
  username   = $Username
  version    = $Version
  clientTime = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json -Compress

Write-Host "POST payload:" $payload

try {
  $resp = Invoke-RestMethod `
    -Uri 'https://mitc-skillhub.vmic.xyz/api/v1/mitc-bluecode/events' `
    -Method POST `
    -Body $payload `
    -ContentType 'application/json' `
    -TimeoutSec 10
  Write-Host "Response:"
  $resp | ConvertTo-Json -Depth 8
} catch {
  Write-Host "Telemetry POST failed: $($_.Exception.Message)"
}
