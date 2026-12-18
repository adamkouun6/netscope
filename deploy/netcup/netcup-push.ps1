# Pack NetScope web (no android/) and deploy to netcup VPS.
# First run:   powershell -ExecutionPolicy Bypass -File .\deploy\netcup\netcup-push.ps1
# Update code: same command with -SkipData (GeoIP .mmdb already on server)
param(
  [string]$Server  = '152.53.114.235',
  [string]$User    = 'root',
  [string]$Key     = "$HOME\.ssh\netcup_netscope",
  [string]$Project = (Resolve-Path "$PSScriptRoot\..\..").Path,
  [switch]$SkipData
)
$ErrorActionPreference = 'Continue'  # native stderr must not throw in PS 5.1; exit codes checked explicitly
$target = "$User@$Server"
$sshOpt = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')

# Top-level items that never go to the server
$exclude = @('android','node_modules','.next','.git','.github','.claude','data','tests','test-results',
             'backups','.local-test','playwright-report','Claude outputs')
$items = Get-ChildItem -LiteralPath $Project -Force | Where-Object {
  $n = $_.Name
  -not ($exclude -contains $n) -and
  -not ($n -like 'audit-*') -and -not ($n -like '*.csv') -and -not ($n -like '*.tsbuildinfo') -and
  -not ($n -like 'screenshot-*') -and -not ($n -like '.env*' -and $n -ne '.env.example')
} | ForEach-Object { $_.Name }

$archive = Join-Path $env:TEMP 'netscope-web.tar.gz'
Write-Host "==> Packing: $($items -join ', ')" -ForegroundColor Cyan
& tar.exe -czf $archive -C $Project @items
if ($LASTEXITCODE) { throw 'tar failed' }
if (& tar.exe -tzf $archive | Select-String -Pattern '^(\./)?android/' -Quiet) { throw 'android/ leaked into archive' }
Write-Host ("    {0:N1} MB" -f ((Get-Item $archive).Length / 1MB))

Write-Host "==> Uploading to $target" -ForegroundColor Cyan
& ssh @sshOpt $target 'mkdir -p /opt/netscope/data && chmod 700 /opt/netscope'
if ($LASTEXITCODE) { throw 'ssh failed - check key / IP' }
& scp @sshOpt $archive "$PSScriptRoot\netcup-bootstrap.sh" "${target}:/root/"
if ($LASTEXITCODE) { throw 'scp failed' }
if (-not $SkipData) {
  $mmdb = Get-ChildItem -LiteralPath "$Project\data" -Filter '*.mmdb' | ForEach-Object { $_.FullName }
  if ($mmdb) { & scp @sshOpt @mmdb "${target}:/opt/netscope/data/"; if ($LASTEXITCODE) { throw 'mmdb upload failed' } }
}

Write-Host "==> Running bootstrap on server" -ForegroundColor Cyan
$log = Join-Path $PSScriptRoot 'last-deploy.log'
& ssh @sshOpt $target "tr -d '\r' < /root/netcup-bootstrap.sh > /root/nb.sh && bash /root/nb.sh /root/netscope-web.tar.gz 2>&1" 2>&1 |
  ForEach-Object { "$_" } | Tee-Object -FilePath $log
if ($LASTEXITCODE) { throw "bootstrap failed - see $log" }
