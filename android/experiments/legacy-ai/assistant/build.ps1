param([Parameter(Mandatory)][string]$Sdk)
$ErrorActionPreference = 'Stop'
$rev = '825eb91a66f824242761014c0cd8aea9e9191772'
$hash = 'AE0CE319332BACA6518CB4B2972D3C1F2B26A8914F42EF0554E4701ED56C55CB'
$root = (Resolve-Path "$PSScriptRoot/..").Path
$archive = "$root/build/llama.tar.gz"
$src = "$root/build/llama-$rev"
$tools = "$Sdk/cmake/3.22.1/bin"
$ndk = "$Sdk/ndk/28.2.13676358"
if (!(Test-Path "$src/.verified")) {
    New-Item -ItemType Directory -Force -Path $src | Out-Null
    if (!(Test-Path $archive) -or (Get-FileHash $archive).Hash -ne $hash) {
        & curl.exe -fsSL --retry 2 "https://codeload.github.com/ggml-org/llama.cpp/tar.gz/$rev" -o $archive
        if ($LASTEXITCODE -or (Get-FileHash $archive).Hash -ne $hash) { throw "Invalid llama.cpp archive" }
    }
    & tar.exe -xzf $archive -C $src --strip-components=1
    if ($LASTEXITCODE) { throw "llama.cpp extraction failed" }
    Set-Content -LiteralPath "$src/.verified" -Value $hash
}
foreach ($abi in @('arm64-v8a','x86_64')) {
    $out = "$root/build/chat/$abi"
    & "$tools/cmake.exe" -S $PSScriptRoot -B $out -G Ninja "-DCMAKE_MAKE_PROGRAM=$tools/ninja.exe" `
        "-DCMAKE_TOOLCHAIN_FILE=$ndk/build/cmake/android.toolchain.cmake" "-DLLAMA_SRC=$src" `
        "-DANDROID_ABI=$abi" "-DANDROID_PLATFORM=android-29" "-DANDROID_STL=c++_static" "-DCMAKE_BUILD_TYPE=Release"
    if ($LASTEXITCODE) { throw "CMake configure failed" }
    & "$tools/cmake.exe" --build $out --target netscope_chat -j 6
    if ($LASTEXITCODE) { throw "Chat library build failed" }
    $dest = "$root/build/chat-libs/$abi"
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item -LiteralPath "$out/libnetscope_chat.so" -Destination $dest
    Copy-Item -LiteralPath "$out/libnetscope_cpu.so" -Destination $dest
    if ($abi -eq 'arm64-v8a') { Copy-Item -LiteralPath "$out/libnetscope_fast.so" -Destination $dest }
}
