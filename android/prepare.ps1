# Windows x64. Install the Android build dependencies inside the project only.
$ErrorActionPreference = 'Stop'
$work = Join-Path (Split-Path -Parent $PSScriptRoot) 'var\android-build'
New-Item -ItemType Directory -Force -Path $work | Out-Null

function Get-EposArtifact([string]$Uri, [string]$File, [string]$Checksum) {
    $algorithm = if ($Checksum.Length -eq 40) { 'SHA1' } else { 'SHA256' }
    if (!(Test-Path -LiteralPath $File) -or
            ((Get-FileHash -LiteralPath $File -Algorithm $algorithm).Hash -ne $Checksum)) {
        & curl.exe -fLsS --connect-timeout 30 --max-time 1800 --retry 3 --output $File $Uri
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $File" }
    }
    if ((Get-FileHash -LiteralPath $File -Algorithm $algorithm).Hash -ne $Checksum) {
        throw "Checksum mismatch: $File"
    }
}

function Expand-EposTool([string]$File,[string]$Folder) {
    New-Item -Path $Folder -ItemType Directory -Force | Out-Null
    & tar.exe -xf $File -C $Folder
    if ($LASTEXITCODE -ne 0) { throw "Extraction failed: $File" }
}

Push-Location -LiteralPath $work
try {
    $google = 'https://dl.google.com/android/repository'
    if (!(Test-Path -LiteralPath 'jdk\jdk-21.0.13.1+2\bin\java.exe')) {
        Get-EposArtifact 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13.1_2.zip' 'jdk.zip' 'bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2'
        Expand-EposTool 'jdk.zip' 'jdk'
    }
    if (!(Test-Path -LiteralPath 'sdk\platforms\android-36\android.jar')) {
        Get-EposArtifact "$google/platform-36_r02.zip" 'api36.zip' '2c1a80dd4d9f7d0e6dd336ec603d9b5c55a6f576'
        Expand-EposTool 'api36.zip' 'sdk\platforms'
    }
    if (!(Test-Path -LiteralPath 'sdk\build-tools\android-16\aapt2.exe')) {
        Get-EposArtifact "$google/build-tools_r36_windows.zip" 'bt36.zip' 'f16ccffd34de8790dede813a6c7d8e2c11a27b50'
        Expand-EposTool 'bt36.zip' 'sdk\build-tools'
    }
    if (!(Test-Path -LiteralPath 'ndk\bin\clang.exe') -or
        !(Test-Path -LiteralPath 'ndk\sysroot\usr\lib\arm-linux-androideabi\26\libc.so')) {
        Get-EposArtifact "$google/android-ndk-r29-windows.zip" 'ndk.zip' 'ab3bb30fbb9e6903666d60c55d11e78b04e07472'
        $p = 'android-ndk-r29/toolchains/llvm/prebuilt/windows-x86_64'
        $parts = @("$p/bin/clang.exe","$p/bin/ld.lld.exe","$p/bin/llvm-readelf.exe",
            "$p/bin/libwinpthread-1.dll","$p/bin/libxml2.dll","$p/lib/clang/21/include",
            "$p/lib/clang/21/lib/linux","$p/sysroot/usr/include")
        foreach ($abi in @('aarch64-linux-android','arm-linux-androideabi','x86_64-linux-android')) {
            $parts += "$p/sysroot/usr/lib/$abi/26"
            $parts += "$p/sysroot/usr/lib/$abi/libc++_shared.so"
        }
        New-Item -Path 'ndk' -ItemType Directory -Force | Out-Null
        & tar.exe -xf ndk.zip --strip-components 5 -C ndk @parts
        if ($LASTEXITCODE -ne 0) { throw 'Cannot extract NDK' }
    }
    if (!(Test-Path -LiteralPath 'mobile\bin\arm64-v8a\libnode.so')) {
        Get-EposArtifact 'https://github.com/fogtape/nodejs-mobile/releases/download/v24.22.1-0/nodejs-mobile-android-lite-24.22.1-0.zip' 'node24.zip' '87ac319660b9dbff1c3a878d5dec2e15560a42f04d7660c8ddaf87c24627ac82'
        Expand-EposTool 'node24.zip' 'mobile'
    }
    Get-EposArtifact 'https://raw.githubusercontent.com/nodejs/node/v24.22.1/LICENSE' 'mobile\LICENSE' '5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace'
    Write-Output "Epos build tools ready in $work"
} finally {
    Pop-Location
}
