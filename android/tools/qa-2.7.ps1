# NetScope 2.7.0 QA: unit tests, lint, QA APK, install on the connected phone, logs.
#   qa-2.7.cmd            build + test + install
#   qa-2.7.cmd -Logs      collect logcat, Private DNS mode and battery stats from the phone
#   qa-2.7.cmd -ResetBattery   reset battery stats before the whole-device experiment
# Everything is written to android\build\qa-2.7*.log. No secrets are read or printed.
param([switch]$Logs, [switch]$ResetBattery)
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path "$PSScriptRoot\..").Path
$log = Join-Path $root 'build\qa-2.7.log'
New-Item -ItemType Directory -Force -Path (Join-Path $root 'build') | Out-Null
function S($m) { $l = "$(Get-Date -Format HH:mm:ss) $m"; Write-Host $l -ForegroundColor Yellow; Add-Content -Path $log -Value $l -Encoding UTF8 }
# Tee-Object writes UTF-16 on PowerShell 5.1; keep the whole log UTF-8.
filter ToLog { Add-Content -Path $log -Value "$_" -Encoding UTF8; "$_" }
$pkg = 'uk.org.netscope.qa27'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
$adb = if ($sdk) { Join-Path $sdk 'platform-tools\adb.exe' } else { 'adb.exe' }

function Device {
  $list = & $adb devices 2>$null | Select-String -Pattern '\tdevice$'
  if (-not $list) { S 'NO PHONE: connect the S22 by USB, allow USB debugging, run again'; return $false }
  S ("phone: " + ((& $adb shell getprop ro.product.model) -join '') + " / Android " + ((& $adb shell getprop ro.build.version.release) -join ''))
  return $true
}

if ($ResetBattery) {
  Set-Content -Path $log -Value '' -Encoding UTF8
  if (Device) { & $adb shell dumpsys batterystats --reset | Out-Null; S 'battery stats reset - note the battery % now'; S ("battery: " + ((& $adb shell dumpsys battery | Select-String 'level') -join ' ')) }
  Read-Host 'Press Enter to close'; exit
}

if ($Logs) {
  $out = Join-Path $root 'build\qa-2.7-logs.log'
  Set-Content -Path $out -Value "NetScope 2.7 QA logs $(Get-Date -Format s)" -Encoding UTF8
  if (Device) {
    Add-Content -Encoding UTF8 $out ("private_dns_mode: " + ((& $adb shell settings get global private_dns_mode) -join ''))
    Add-Content -Encoding UTF8 $out ("private_dns_specifier: " + ((& $adb shell settings get global private_dns_specifier) -join ''))
    Add-Content -Encoding UTF8 $out ("battery: " + ((& $adb shell dumpsys battery | Select-String 'level') -join ' '))
    Add-Content -Encoding UTF8 $out '--- logcat (NetScope) ---'
    & $adb logcat -d -v time -s NetScopeFirewall:V NetScope:V AndroidRuntime:E 2>&1 | Select-Object -Last 400 | Add-Content -Encoding UTF8 $out
    Add-Content -Encoding UTF8 $out '--- batterystats (package) ---'
    & $adb shell dumpsys batterystats $pkg 2>&1 | Select-String -Pattern 'Estimated power use|Uid u0a|Computed drain|cpu=|wake' | Select-Object -First 60 | Add-Content -Encoding UTF8 $out
    Add-Content -Encoding UTF8 $out '--- package ---'
    & $adb shell dumpsys package $pkg | Select-String -Pattern 'versionName|versionCode|firstInstallTime' | Add-Content -Encoding UTF8 $out
    S "logs saved: $out"
  }
  Read-Host 'Press Enter to close'; exit
}

Set-Content -Path $log -Value "NetScope 2.7.0 QA $(Get-Date -Format s)" -Encoding UTF8
Push-Location $root
try {
  S 'STEP1 unit tests + lint + QA APK (several minutes)'
  # --continue: a lint finding must not hide unit-test results or block the APK.
  & .\gradlew.bat --console=plain --continue -PparallelQa :app:testDebugUnitTest :app:assembleQa :app:lintDebug 2>&1 |
    ToLog | Select-String -Pattern 'BUILD|FAILED|error:|e: |tests completed|warning: \[' | ForEach-Object { Write-Host $_ }
  $gradle = $LASTEXITCODE
  if ($gradle -ne 0) { S 'GRADLE REPORTED FAILURES - send build\qa-2.7.log to Claude' }
  $apk = 'app\build\outputs\apk\qa\app-qa.apk'
  if (-not (Test-Path $apk)) { S "APK not found: $apk (build failed)"; return }
  $dest = 'build\NetScope-2.7.0-S22.apk'
  Copy-Item $apk $dest -Force
  S ("APK: $dest  SHA-256 " + (Get-FileHash $dest -Algorithm SHA256).Hash)
  S 'unit test report: app\build\reports\tests\testDebugUnitTest\index.html'
  S 'lint report: app\build\reports\lint-results-debug.html'

  S 'STEP2 install on the phone'
  if (-not (Device)) { return }
  & $adb install -r $dest 2>&1 | ToLog | Out-Host
  if ($LASTEXITCODE -ne 0) { S 'install failed'; return }
  & $adb logcat -c 2>$null
  & $adb shell monkey -p $pkg -c android.intent.category.LAUNCHER 1 2>&1 | Out-Null
  S ("installed: " + ((& $adb shell dumpsys package $pkg | Select-String 'versionName') -join ''))
  S ("private DNS mode: " + ((& $adb shell settings get global private_dns_mode) -join ''))
  if ($gradle -eq 0) { S 'DONE OK - "NetScope 2.7 QA" is open on the phone' } else { S 'APK installed, but tests or lint reported problems - send the log' }
} finally { Pop-Location; Read-Host 'Press Enter to close' }
