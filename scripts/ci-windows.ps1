# Run in a clean Windows checkout. No publishing permissions or signing credentials.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location (Join-Path $PSScriptRoot '..')
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a stable numeric version' }
$commit = git rev-parse HEAD
if ($env:GITHUB_SHA -and $commit -ne $env:GITHUB_SHA) { throw 'Unexpected checkout' }
if ($env:GITHUB_REF_TYPE -eq 'tag' -and $env:GITHUB_REF_NAME -cne "v$version") { throw 'Tag/version mismatch' }
if (git status --porcelain) { throw 'Dirty checkout' }
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
npm.cmd ci --no-audit --no-fund
npm.cmd run typecheck
npm.cmd test
npm.cmd run verify:engine
npm.cmd run build:native
npm.cmd run prepare:translation -- en-fr fr-en en-es es-en
pwsh -NoProfile -File training/bilgeulak/build-worker.ps1 -ProvisionHeaders
$worker = (Get-FileHash .cache/bilgeulak-training/bilgeulak-worker.exe).Hash
if ($worker -ne (Get-Content training/bilgeulak/worker.lock.json -Raw | ConvertFrom-Json).sha256) {
    throw "Worker hash mismatch ($worker). Review the MSVC toolchain and build inputs."
}
pwsh -NoProfile -File tests/services/provision-llama.ps1
pwsh -NoProfile -File tests/services/provision-llama.ps1 -Vulkan
if (git status --porcelain) { throw 'Build preparation modified the checkout' }
$parent = "release/$version"
$existing = @()
if (Test-Path $parent) { $existing = @(Get-ChildItem $parent -Directory -Name) }
npm.cmd run package:win -- --local-integrated
$created = @(Get-ChildItem $parent -Directory | Where-Object { $_.Name -notin $existing })
if ($created.Count -ne 1) { throw 'Expected one new distribution' }
$folder = $created[0].FullName
node scripts/verify-package.mjs "$folder" --local-integrated
$report = Get-Content "$folder/package-verification.json" -Raw | ConvertFrom-Json
$name = "Sapifortis-Full-Setup-$version-x64.exe"
if (!$report.passed -or !$report.localIntegrated -or !$report.source.clean -or
    $report.source.commit -ne $commit -or $report.installer -cne $name) { throw 'Invalid package identity' }
node scripts/smoke-prototype.mjs "--exe=$folder/win-unpacked/Sapifortis.exe" --bilgeulak-integrated
if (git status --porcelain) { throw 'Build modified the checkout' }
$hash = (Get-FileHash "$folder/$name").Hash.ToLowerInvariant()
"$hash  $name" | Set-Content "$folder/installer-sha256.txt" -Encoding ascii
if ($env:GITHUB_OUTPUT) {
    "folder=$($folder.Replace('\','/'))" >> $env:GITHUB_OUTPUT
    "installer=$name" >> $env:GITHUB_OUTPUT
    "sha256=$hash" >> $env:GITHUB_OUTPUT
}
Write-Output "$hash  $name"
