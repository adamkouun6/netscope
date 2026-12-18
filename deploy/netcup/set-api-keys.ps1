# Store API keys on the NetScope server without showing them anywhere.
# Keys are typed hidden, sent over SSH stdin, written to /opt/netscope/.env (mode 600),
# then each key is tested from the server. Only HTTP status codes are printed.
$ErrorActionPreference = 'Continue'
$Server = '152.53.114.235'
$Key = "$HOME\.ssh\netcup_netscope"
$sshOpt = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new')
$log = Join-Path $PSScriptRoot 'api-keys.log'
function S($m){ $l = "$(Get-Date -Format HH:mm:ss) $m"; Write-Host $l -ForegroundColor Yellow; Add-Content -Path $log -Value $l -Encoding UTF8 }
Set-Content -Path $log -Value '' -Encoding UTF8
$names = [ordered]@{
  'CLOUDFLARE_RADAR_TOKEN' = 'Cloudflare Radar API token'
  'ABUSECH_AUTH_KEY'       = 'abuse.ch Auth-Key'
  'ABUSEIPDB_API_KEY'      = 'AbuseIPDB API key'
  'IPINFO_LITE_TOKEN'      = 'IPinfo Lite token'
}
$lines = @()
try {
  foreach ($n in $names.Keys) {
    $sec = Read-Host -AsSecureString "$($names[$n]) (Enter = keep current)"
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $v = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
    if (-not $v) { S "$n skipped"; continue }
    if ($v -notmatch '^[A-Za-z0-9._\-]{10,200}$') { throw "$n has unexpected characters or length - copy it again" }
    $lines += "$n=$v"
    S "$n read ($($v.Length) chars)"
  }
  if (-not $lines) { throw 'nothing entered' }
  $remote = @'
set -euo pipefail
cd /opt/netscope
cp -p .env ".env.bak-$(date +%Y%m%d-%H%M%S)"
while IFS= read -r line; do
  line=${line%$'\r'}; [ -z "$line" ] && continue
  k=${line%%=*}; v=${line#*=}
  case "$k" in CLOUDFLARE_RADAR_TOKEN|ABUSECH_AUTH_KEY|ABUSEIPDB_API_KEY|IPINFO_LITE_TOKEN) ;; *) echo "refused $k"; exit 1;; esac
  if grep -q "^$k=" .env; then sed -i "s|^$k=.*|$k=$v|" .env; else printf '%s=%s\n' "$k" "$v" >> .env; fi
  echo "stored $k"
done
chmod 600 .env
get(){ grep "^$1=" .env | cut -d= -f2- || true; }
t=$(get CLOUDFLARE_RADAR_TOKEN); if [ -n "$t" ]; then
  v=$(curl -s --max-time 15 -H "Authorization: Bearer $t" https://api.cloudflare.com/client/v4/user/tokens/verify || true)
  echo "test Radar token: $(printf '%s' "$v" | grep -o '"status": *"[a-z]*"\|"message": *"[^"]*"' | head -2 | tr '\n' ' ')"
  echo "test Radar data: HTTP $(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H "Authorization: Bearer $t" 'https://api.cloudflare.com/client/v4/radar/attacks/layer7/top/locations/target?dateRange=7d&limit=5')"; fi
t=$(get ABUSECH_AUTH_KEY); if [ -n "$t" ]; then
  r=$(curl -s --max-time 15 -H "Auth-Key: $t" 'https://urlhaus-api.abuse.ch/v1/urls/recent/limit/1/' || true)
  echo "test abuse.ch: $(printf '%s' "$r" | grep -o '"query_status": *"[a-z_]*"' | head -1)"; fi
t=$(get ABUSEIPDB_API_KEY); if [ -n "$t" ]; then
  echo "test AbuseIPDB: HTTP $(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -G 'https://api.abuseipdb.com/api/v2/check' --data-urlencode 'ipAddress=1.1.1.1' -H "Key: $t" -H 'Accept: application/json')"; fi
t=$(get IPINFO_LITE_TOKEN); if [ -n "$t" ]; then
  echo "test IPinfo Lite API: HTTP $(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://api.ipinfo.io/lite/8.8.8.8?token=$t")"
  echo "test IPinfo Lite download: HTTP $(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -r 0-1023 "https://ipinfo.io/data/ipinfo_lite.mmdb?token=$t")"; fi
docker compose -p netscope up -d --wait web gateway >/dev/null 2>&1 && echo "web restarted"
echo "features: $(curl -s --max-time 10 --resolve netscope.org.uk:443:127.0.0.1 https://netscope.org.uk/api/features)"
'@
  $remote = $remote -replace "`r", ''
  S 'sending to server'
  # Base64 keeps PowerShell 5.1 from mangling quotes in the remote script; keys travel only on stdin.
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))
  ($lines -join "`n") + "`n" | & ssh @sshOpt "root@$Server" "echo $b64 | base64 -d > /root/.set-keys.sh && bash /root/.set-keys.sh; rc=`$?; rm -f /root/.set-keys.sh; exit `$rc" 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $log -Append
  if ($LASTEXITCODE -ne 0) { throw 'server step failed - see log' }
  S 'DONE OK'
} catch { S "FAILED: $_" } finally { $lines = $null; $v = $null }
Read-Host 'Press Enter to close'
