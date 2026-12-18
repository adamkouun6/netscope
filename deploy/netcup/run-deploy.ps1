# One-click: key -> authorize on server -> deploy. Progress mirrored to status.log
$ErrorActionPreference = 'Continue'  # native stderr must not throw in PS 5.1; exit codes checked explicitly
$Server = '152.53.114.235'
$Key = "$HOME\.ssh\netcup_netscope"
$status = Join-Path $PSScriptRoot 'status.log'
function S($m){ $l = "$(Get-Date -Format HH:mm:ss) $m"; Write-Host $l -ForegroundColor Yellow; Add-Content -Path $status -Value $l -Encoding UTF8 }
Set-Content -Path $status -Value '' -Encoding UTF8
try {
  New-Item -ItemType Directory -Force "$HOME\.ssh" | Out-Null
  if (-not (Test-Path $Key)) {
    S 'STEP1 creating SSH key (enter a passphrase or just press Enter twice)'
    & ssh-keygen -t ed25519 -C 'netcup-netscope' -f $Key
    if ($LASTEXITCODE) { throw 'ssh-keygen failed' }
  } else { S 'STEP1 key already exists' }

  & ssh -i $Key -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "root@$Server" true 2>$null
  if ($LASTEXITCODE) {
    S 'STEP2 WAITING FOR USER: type the netcup ROOT PASSWORD in this window'
    S '       (switch keyboard to EN layout; input is invisible; you get 3 tries)'
    $pub = (Get-Content "$Key.pub" -Raw).Trim()
    & ssh -o StrictHostKeyChecking=accept-new -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive -o NumberOfPasswordPrompts=3 "root@$Server" "umask 077; mkdir -p ~/.ssh; grep -qxF '$pub' ~/.ssh/authorized_keys 2>/dev/null || echo '$pub' >> ~/.ssh/authorized_keys"
    if ($LASTEXITCODE -ne 0) { throw 'could not install key: wrong root password, or password login disabled on server' }
    & ssh -i $Key -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no "root@$Server" true
    if ($LASTEXITCODE) { throw 'key login still fails' }
  }
  S 'STEP2 key login OK'
  S 'STEP3 deploying (build takes 5-15 min)'
  & "$PSScriptRoot\netcup-push.ps1" -Server $Server -Key $Key
  S 'DONE OK'
} catch {
  S "FAILED: $_"
}
Read-Host 'Press Enter to close'
