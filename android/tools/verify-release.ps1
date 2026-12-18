$ErrorActionPreference = 'Stop'
$expected = ($env:NETSCOPE_CERT_SHA256 -replace '[:\s]', '')
if ($expected -notmatch '^[0-9a-fA-F]{64}$') {
    throw 'Set NETSCOPE_CERT_SHA256 to the approved signing certificate fingerprint.'
}
Push-Location "$PSScriptRoot/.."
try {
    & .\gradlew.bat :app:testDebugUnitTest :app:verifyCountryAsset :app:lintDebug :app:assembleRelease :app:bundleRelease
    if ($LASTEXITCODE -ne 0) { throw 'Release build or checks failed.' }
    $cert = & "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --print-certs app\build\outputs\apk\release\app-release.apk
    if ($LASTEXITCODE -ne 0 -or ($cert -match 'CN=Android Debug') -or
        -not ($cert -match "^Signer #1 certificate SHA-256 digest: $expected$")) {
        throw 'Unexpected release signing certificate.'
    }
    Write-Output 'Release APK signature verified.'
} finally {
    Pop-Location
}
