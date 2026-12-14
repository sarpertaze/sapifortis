param([switch] $VerifyOnly, [switch] $Vulkan)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$cache = Join-Path $repo '.cache\native'
$folder = if ($Vulkan) { 'llama-vulkan' } else { 'llama' }
$target = Join-Path $cache $folder
$manifestFile = Join-Path $PSScriptRoot ($folder + '.runtime.json')
$manifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
$source = 'https://github.com/ggml-org/llama.cpp/releases/download/b12977/llama-b12977-bin-win-cpu-x64.zip'
$sourceHash = '1c61e1b217253870cd32b1f8b066c8d9873776b30a3f26720f33468361dd78f8'
$sourceSize = 25598865
$licenseSource = 'https://raw.githubusercontent.com/ggml-org/llama.cpp/1579b02545274244eb159d204218d8dfab37baf0/LICENSE'
if ($Vulkan) {
    $source = 'https://github.com/ggml-org/llama.cpp/releases/download/b12977/llama-b12977-bin-win-vulkan-x64.zip'
    $sourceHash = '7eb25d19b6279242eadcd6bca45a1ffb2660b7de7fe074014ae6e2dc739c511f'
    $sourceSize = 38599391
}

function Confirm-Runtime {
    param([string] $Directory)
    foreach ($entry in $manifest.files) {
        if ($entry.name -notmatch '^[\w.-]+$') { throw 'Invalid runtime manifest file name.' }
        $file = Join-Path $Directory $entry.name
        $item = Get-Item -LiteralPath $file
        $digest = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($item.Length -ne $entry.bytes -or $digest -ne $entry.sha256) {
            throw "Runtime checksum or length mismatch for $($entry.name)."
        }
    }
    if (@(Get-ChildItem -LiteralPath $Directory -File).Count -ne @($manifest.files).Count + 1) {
        throw 'The runtime directory contains unexpected files.'
    }
    & (Join-Path $Directory 'llama-server.exe') --version
    if ($LASTEXITCODE -ne 0) { throw 'The pinned worker did not launch.' }
}

if (Test-Path -LiteralPath $target) {
    Confirm-Runtime $target
    exit 0
}
if ($VerifyOnly) { throw 'The pinned runtime has not been provisioned.' }

New-Item -ItemType Directory -Path $cache -Force | Out-Null
$stage = Join-Path $cache ('llama-stage-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    $archive = Join-Path $stage 'upstream.zip'
    & curl.exe --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --max-time 240 --output $archive $source
    if ($LASTEXITCODE -ne 0) { throw 'The official llama.cpp archive could not be downloaded.' }
    if ((Get-Item -LiteralPath $archive).Length -ne $sourceSize -or
        (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sourceHash) {
        throw 'The official llama.cpp archive did not match its size and SHA-256.'
    }
    $expanded = Join-Path $stage 'expanded'
    $payload = Join-Path $stage 'payload'
    Expand-Archive -LiteralPath $archive -DestinationPath $expanded
    New-Item -ItemType Directory -Path $payload | Out-Null
    foreach ($entry in $manifest.files) {
        if ($entry.name -notmatch '^[\w.-]+$') { throw 'Invalid runtime manifest file name.' }
        if ($entry.name -ne 'LICENSE-llama.cpp') {
            Copy-Item -LiteralPath (Join-Path $expanded $entry.name) -Destination $payload
        }
    }
    & curl.exe --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --max-time 30 --output (Join-Path $payload 'LICENSE-llama.cpp') $licenseSource
    if ($LASTEXITCODE -ne 0) { throw 'The upstream llama.cpp license could not be downloaded.' }
    Copy-Item -LiteralPath $manifestFile -Destination (Join-Path $payload 'runtime.json')
    Confirm-Runtime $payload
    if (Test-Path -LiteralPath $target) { throw 'Another process installed the runtime simultaneously.' }
    [IO.Directory]::Move($payload, $target)
} finally {
    if (Test-Path -LiteralPath $stage) {
        $resolved = (Resolve-Path -LiteralPath $stage).Path
        if ($resolved.StartsWith($cache + '\llama-stage-', [StringComparison]::OrdinalIgnoreCase) -and
            (Split-Path -Parent $resolved) -eq $cache) {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
