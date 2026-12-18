# One-click: verify DNS, switch netcup server to public HTTPS for netscope.org.uk
$ErrorActionPreference = 'Continue'
$Server = '152.53.114.235'; $Domain = 'netscope.org.uk'
$Key = "$HOME\.ssh\netcup_netscope"
$sshOpt = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')
$log = Join-Path $PSScriptRoot 'golive.log'
function S($m){ $l = "$(Get-Date -Format HH:mm:ss) $m"; Write-Host $l -ForegroundColor Yellow; Add-Content -Path $log -Value $l -Encoding UTF8 }
Set-Content -Path $log -Value '' -Encoding UTF8
try {
  foreach ($h in @($Domain, "www.$Domain")) {
    $r = Resolve-DnsName -Name $h -Type A -Server 1.1.1.1 -DnsOnly -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'A' } | Select-Object -ExpandProperty IPAddress
    S "DNS $h -> $($r -join ', ')"
  }
  $apex = Resolve-DnsName -Name $Domain -Type A -Server 1.1.1.1 -DnsOnly -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'A' } | Select-Object -ExpandProperty IPAddress
  if (@($apex) -notcontains $Server -or @($apex).Count -ne 1) { throw "$Domain must resolve ONLY to $Server (grey cloud). Fix DNS and rerun." }
  & scp @sshOpt "$PSScriptRoot\netcup-golive.sh" "root@${Server}:/root/"
  if ($LASTEXITCODE -ne 0) { throw 'scp failed' }
  & ssh @sshOpt "root@$Server" "tr -d '\r' < /root/netcup-golive.sh > /root/gl.sh && bash /root/gl.sh $Domain $Server 2>&1" 2>&1 |
    ForEach-Object { "$_" } | Tee-Object -FilePath $log -Append
  if ($LASTEXITCODE -ne 0) { throw 'server switch failed - see log' }
  try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 "https://$Domain/readyz"; S "External HTTPS check: $($r.StatusCode) $($r.Content)" }
  catch { S "External HTTPS check failed: $_" }
  S 'DONE OK'
} catch { S "FAILED: $_" }
Read-Host 'Press Enter to close'
