param([switch]$ProvisionHeaders)
$ErrorActionPreference = 'Stop'
$revision = '1579b02545274244eb159d204218d8dfab37baf0'
$target = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../.cache/bilgeulak-training'))
$headers = Join-Path $target 'headers'
New-Item -ItemType Directory -Path $headers -Force | Out-Null
$checks = Get-Content (Join-Path $PSScriptRoot 'headers.lock.json') -Raw | ConvertFrom-Json
foreach ($entry in $checks.PSObject.Properties) {
    $name = $entry.Name
    $file = Join-Path $headers $name
    if (!(Test-Path -LiteralPath $file) -and $ProvisionHeaders) {
        $prefix = if ($name -eq 'llama.h') { 'include' } else { 'ggml/include' }
        Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ggml-org/llama.cpp/$revision/$prefix/$name" -OutFile $file
    }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $entry.Value) { throw "Unverified header $name" }
}
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install the Visual Studio x64 C++ build tools.' }
$env:BILGE_BUILD_VARS = Join-Path $vs 'VC/Auxiliary/Build/vcvars64.bat'
$env:BILGE_BUILD_SRC = Join-Path $PSScriptRoot 'worker.cpp'
Push-Location $target
try {
    & cmd.exe /d /c 'call "%BILGE_BUILD_VARS%" 10.0.26100.0 -vcvars_ver=14.52 >nul && set WindowsSDKVersion && set VCToolsVersion && cl /nologo /O2 /MT /std:c++17 /EHsc /W3 /guard:cf /Iheaders "%BILGE_BUILD_SRC%" /Febilgeulak-worker.exe /link /Brepro /DYNAMICBASE /NXCOMPAT psapi.lib'
    if ($LASTEXITCODE -ne 0) { throw "Native build failed ($LASTEXITCODE)" }
    Get-FileHash -LiteralPath 'bilgeulak-worker.exe'
} finally {
    Pop-Location
}
