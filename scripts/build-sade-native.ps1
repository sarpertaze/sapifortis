param(
  [Parameter(Mandatory)][string]$Checkout,
  [Parameter(Mandatory)][string]$DepotTools,
  [ValidateRange(1, 32)][int]$Jobs = 6,
  [switch]$DocumentPictureInPicture
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$sourceRoot = (Resolve-Path -LiteralPath (Join-Path $Checkout 'src')).Path
$electron = (Resolve-Path -LiteralPath (Join-Path $sourceRoot 'electron')).Path
$depotRoot = (Resolve-Path -LiteralPath $DepotTools).Path
$projectRoot = Split-Path -Parent $PSScriptRoot
$out = Join-Path $sourceRoot 'out\SapifortisSADE'
$electronPin = '65f7e8dd3f459b24ea0d923aab5beb614f22133e'
$chromiumPin = '042a36984cdc66be17d57c6e7d48e030d00068e4'

if ((git -C $electron rev-parse HEAD) -ne $electronPin -or $LASTEXITCODE -ne 0) {
  throw "Expected pinned Electron commit $electronPin."
}
git -C $sourceRoot merge-base --is-ancestor $chromiumPin HEAD
if ($LASTEXITCODE -ne 0) { throw "Expected Chromium $chromiumPin with the pinned Electron patch series." }

$patches = @(
  @{ Scope = $sourceRoot; File = (Join-Path $projectRoot 'native\sade\0001-adaptive-parallel-job.patch') },
  @{ Scope = $electron; File = (Join-Path $projectRoot 'native\sade\0002-electron-download-bridge.patch') }
)
if ($DocumentPictureInPicture) {
  $patches += @(
    @{
      Scope = $electron
      File = (Join-Path $projectRoot 'native\sade\0003-electron-document-pip.patch')
      Sha256 = 'C9D29A8743B350B91A24CE40D8F71575F12F0D705BD9F2499A9B94EF0ED93E2F'
    },
    @{
      Scope = $electron
      File = (Join-Path $projectRoot 'native\sade\0004-electron-document-pip-marker.patch')
      Sha256 = '799A8AE261AFD8A7DCEE182E1F134C0C8076547A5FC454663E37DC1BB0D11C00'
    }
  )
}
foreach ($patch in $patches) {
  if (!(Test-Path -LiteralPath $patch.File -PathType Leaf)) { throw "Missing native patch $($patch.File)." }
  if ($patch.Sha256 -and (Get-FileHash -LiteralPath $patch.File -Algorithm SHA256).Hash -ne $patch.Sha256) {
    throw "Native patch fingerprint differs from the pinned input: $($patch.File)."
  }
  git -C $patch.Scope apply --reverse --check --quiet $patch.File 2>$null
  if ($LASTEXITCODE -eq 0) { continue }
  git -C $patch.Scope apply --check $patch.File
  if ($LASTEXITCODE -ne 0) { throw "Cannot apply $($patch.File) to $($patch.Scope)." }
  $patch.Apply = $true
}
foreach ($patch in $patches) {
  if (!$patch.Apply) { continue }
  git -C $patch.Scope apply $patch.File
  if ($LASTEXITCODE -ne 0) { throw "Patch application failed for $($patch.File)." }
}

$argsFile = Join-Path $out 'args.gn'
$gnArgs = @'
import("//electron/build/args/release.gn")
target_cpu = "x64"
use_siso = false
symbol_level = 0
blink_symbol_level = 0
v8_symbol_level = 0
'@
New-Item -ItemType Directory -Path $out -Force | Out-Null
if (Test-Path -LiteralPath $argsFile) {
  if ((Get-Content -LiteralPath $argsFile -Raw).Trim() -ne $gnArgs.Trim()) {
    throw "The existing $argsFile has different build arguments."
  }
} else {
  $gnArgs | Set-Content -LiteralPath $argsFile -Encoding ascii
}

$previousPath = $env:PATH
$previousToolchain = $env:DEPOT_TOOLS_WIN_TOOLCHAIN
$previousUpdate = $env:DEPOT_TOOLS_UPDATE
$previousVisualStudio = $env:vs2026_install
Push-Location -LiteralPath $sourceRoot
try {
  $env:PATH = "$depotRoot;$env:PATH"
  $env:DEPOT_TOOLS_WIN_TOOLCHAIN = '0'
  $env:DEPOT_TOOLS_UPDATE = '0'
  if (!$env:vs2026_install) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (Test-Path -LiteralPath $vswhere -PathType Leaf) {
      $env:vs2026_install = & $vswhere -latest -version '[18.0,19.0)' -products '*' `
        -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 Microsoft.VisualStudio.Component.VC.ATLMFC `
        -property installationPath
    }
  }
  & (Join-Path $depotRoot 'gn.bat') gen 'out/SapifortisSADE' --fail-on-unused-args
  if ($LASTEXITCODE -ne 0) { throw 'GN generation failed.' }
  & (Join-Path $depotRoot 'autoninja.bat') -C 'out/SapifortisSADE' -j $Jobs `
    'components/download/internal/common:internal' 'electron:electron_dist_zip'
  if ($LASTEXITCODE -ne 0) { throw 'The pinned Electron distribution build failed.' }
  Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $out 'dist.zip')
} finally {
  $env:PATH = $previousPath
  $env:DEPOT_TOOLS_WIN_TOOLCHAIN = $previousToolchain
  $env:DEPOT_TOOLS_UPDATE = $previousUpdate
  $env:vs2026_install = $previousVisualStudio
  Pop-Location
}
