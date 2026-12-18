# One-click update: set server-side .env values, then redeploy current code (no GeoIP re-upload)
$ErrorActionPreference = 'Continue'
$Server = '152.53.114.235'
$Key = "$HOME\.ssh\netcup_netscope"
$OperatorEmail = 'netscope6@zohomail.eu'
$sshOpt = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')
$status = Join-Path $PSScriptRoot 'status.log'
function S($m){ $l = "$(Get-Date -Format HH:mm:ss) $m"; Write-Host $l -ForegroundColor Yellow; Add-Content -Path $status -Value $l -Encoding UTF8 }
Set-Content -Path $status -Value '' -Encoding UTF8
try {
  S "UPDATE1 setting OPERATOR_EMAIL on server"
  & ssh @sshOpt "root@$Server" "cd /opt/netscope && cp -p .env .env.bak-`$(date +%Y%m%d-%H%M%S) && (grep -q '^OPERATOR_EMAIL=' .env && sed -i 's|^OPERATOR_EMAIL=.*|OPERATOR_EMAIL=$OperatorEmail|' .env || echo 'OPERATOR_EMAIL=$OperatorEmail' >> .env) && grep -E '^(OPERATOR_EMAIL|SITE_ADDRESS|PUBLIC_ORIGIN)=' .env"
  if ($LASTEXITCODE -ne 0) { throw 'could not update .env' }
  S "UPDATE2 redeploying code (build 3-6 min)"
  & "$PSScriptRoot\netcup-push.ps1" -Server $Server -Key $Key -SkipData
  if (-not $?) { throw 'push failed' }
  S 'DONE OK'
} catch { S "FAILED: $_" }
Read-Host 'Press Enter to close'
