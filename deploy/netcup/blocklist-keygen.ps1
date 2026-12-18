# Create (once) the signing key for NetScope blocklists on the server.
# The private key is generated ON THE SERVER and stays in the Docker volume netscope_blocklist-key.
# You type a backup passphrase (hidden); the server returns the private key ENCRYPTED with it,
# which is saved to %USERPROFILE%\NetScope-keys\ (outside the project, never uploaded).
# The public key is saved next to this script: it goes into the Android app (Release C).
# Restore after a server loss:  blocklist-keygen.cmd -Restore "C:\path\blocklist-key-backup-<id>.pem"
param([string]$Restore = '')
$ErrorActionPreference = 'Continue'
# PS 5.1 pipes text to native programs as US-ASCII by default: a Cyrillic passphrase would become '????'.
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
$Server = '152.53.114.235'
$Key = "$HOME\.ssh\netcup_netscope"
$sshOpt = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')
$log = Join-Path $PSScriptRoot 'blocklist-keygen.log'
$vault = Join-Path $HOME 'NetScope-keys'
function S($m){ $l = "$(Get-Date -Format HH:mm:ss) $m"; Write-Host $l -ForegroundColor Yellow; Add-Content -Path $log -Value $l -Encoding UTF8 }
function ReadSecret($prompt) {
  $sec = Read-Host -AsSecureString $prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
Set-Content -Path $log -Value '' -Encoding UTF8
$pass = $null
try {
  if ($Restore) {
    if (-not (Test-Path -LiteralPath $Restore)) { throw "backup file not found: $Restore" }
    $pass = ReadSecret 'Backup passphrase'
    $payload = $pass + "`n" + ((Get-Content -LiteralPath $Restore -Raw) -replace "`r", '')
    $mode = '--restore'
  } else {
    Write-Host 'Choose a passphrase for the key backup (16+ characters). Store it in your password manager.' -ForegroundColor Cyan
    $pass = ReadSecret 'Backup passphrase'
    if ($pass.Length -lt 16) { throw 'passphrase must be at least 16 characters' }
    $again = ReadSecret 'Repeat passphrase'
    if ($again -cne $pass) { throw 'passphrases do not match' }
    $again = $null
    $payload = $pass + "`n"
    $mode = ''
  }
  $remote = @"
set -euo pipefail
docker volume inspect netscope_blocklist-key >/dev/null 2>&1 || { echo 'volume netscope_blocklist-key missing - run run-update.cmd first'; exit 1; }
docker image inspect netscope-intel:1.0 >/dev/null 2>&1 || { echo 'image netscope-intel:1.0 missing - run run-update.cmd first'; exit 1; }
docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  -v netscope_blocklist-key:/keys netscope-intel:1.0 node services/intel/keygen.mjs $mode
"@ -replace "`r", ''
  S ($(if ($Restore) { 'restoring key on server' } else { 'creating key on server' }))
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))
  # The passphrase travels only on SSH stdin; output is kept in memory, never written to the log as a whole.
  # stdout (key material) and stderr (ssh/docker warnings) are kept apart; stderr goes to a temp file.
  $errFile = [IO.Path]::GetTempFileName()
  $out = $payload | & ssh @sshOpt "root@$Server" "echo $b64 | base64 -d > /root/.bl-keygen.sh && bash /root/.bl-keygen.sh; rc=`$?; rm -f /root/.bl-keygen.sh; exit `$rc" 2> $errFile | ForEach-Object { "$_" }
  $rc = $LASTEXITCODE
  $payload = $null
  $errText = (Get-Content -LiteralPath $errFile -Raw -ErrorAction SilentlyContinue); Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue
  $text = ($out -join "`n")
  # Save an encrypted backup FIRST, whatever else happens: the server prints it only once.
  $backupMatch = [regex]::Match($text, '-----BACKUP START-----\s*([\s\S]+?)\s*-----BACKUP END-----')
  $idMatch = [regex]::Match($text, '(?m)^(CREATED|EXISTS|RESTORED) keyId=([0-9a-f]{16})\s*$')
  if ($backupMatch.Success -and $backupMatch.Groups[1].Value -match 'BEGIN ENCRYPTED PRIVATE KEY') {
    New-Item -ItemType Directory -Force -Path $vault | Out-Null
    $suffix = $(if ($idMatch.Success) { $idMatch.Groups[2].Value } else { Get-Date -Format yyyyMMdd-HHmmss })
    $bf = Join-Path $vault "blocklist-key-backup-$suffix.pem"
    Set-Content -Path $bf -Value $backupMatch.Groups[1].Value -Encoding ASCII
    S "encrypted backup saved: $bf"
  }
  if ($errText) { S ("server/ssh messages: " + (($errText -split "`n" | Where-Object { $_ -notmatch 'PRIVATE KEY' }) -join ' | ')) }
  if ($rc -ne 0) { throw 'server step failed' }
  if (-not $idMatch.Success) { throw 'unexpected answer from server (no keyId line)' }
  $state = $idMatch.Groups[1].Value; $keyId = $idMatch.Groups[2].Value
  $pub = [regex]::Match($text, '-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----').Value
  if (-not $pub) { throw 'public key missing in answer' }
  $pubFile = Join-Path $PSScriptRoot "blocklist-public-key-$keyId.pem"
  Set-Content -Path $pubFile -Value $pub -Encoding ASCII
  S "$state keyId=$keyId"
  S "public key saved: $pubFile"
  if ($state -eq 'CREATED') {
    if (-not $backupMatch.Success) { throw 'encrypted backup missing in answer - the key IS created on the server; tell Claude, do not run again' }
    S 'Copy the backup file and the passphrase to a safe place (password manager, USB). Without them a lost server means a new key and an app update.'
  } elseif ($state -eq 'EXISTS') {
    S 'a key already exists on the server; nothing changed (no new backup)'
  }
  & ssh @sshOpt "root@$Server" 'cd /opt/netscope && docker compose -p netscope restart intel-sync >/dev/null 2>&1 && echo "intel-sync restarted: blocklists will be published within ~5 minutes"' 2>&1 | ForEach-Object { S "$_" }
  S 'DONE OK'
} catch { S "FAILED: $_" } finally { $pass = $null; $payload = $null; $text = $null; $out = $null; $backupMatch = $null }
Read-Host 'Press Enter to close'
