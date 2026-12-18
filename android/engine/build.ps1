param([string]$Sdk = $env:ANDROID_HOME)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $local = Join-Path $PSScriptRoot '../build/go/bin/go.exe'
    $go = if (Test-Path $local) { $local } else { (Get-Command go.exe).Source }
    $bin = Join-Path $Sdk 'ndk/28.2.13676358/toolchains/llvm/prebuilt/windows-x86_64/bin'
    $env:GOOS = 'android'
    $env:CGO_ENABLED = '1'
    foreach ($target in @('amd64,x86_64,x86_64','arm64,arm64-v8a,aarch64')) {
        $arch,$abi,$compiler = $target.Split(',')
        $env:GOARCH = $arch
        $env:CC = "$bin/$compiler-linux-android29-clang.cmd"
        & $go build -mod=readonly -trimpath -buildmode=c-shared -ldflags='-s -w' -o "../build/native/$abi/libnetscope.so" .
        if ($LASTEXITCODE -ne 0) { throw "Build failed for $abi" }
    }
} finally { Pop-Location }
