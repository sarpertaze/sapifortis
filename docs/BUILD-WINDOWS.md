# Build Sapifortis Full on Windows

Use Windows 11 x64, Git, Node.js 24.14 or newer in the 24.x series, npm 11, Python 3.12 or later, PowerShell 7, Rust 1.94 or later with the MSVC x64 target, and Visual Studio Build Tools with the C++ x64 workload, MSVC 14.52 and Windows SDK 10.0.26100.0. The worker explicitly selects this SDK even when a newer SDK is installed. For historical releases, follow the instructions at the corresponding tag. Run the commands from the repository root.

## Install dependencies and prepare the runtime

The v1.2.3 tag now contains build 1.3.0. Install 64-bit 7-Zip in its standard path for profile backups and the archive test. Download the [v1.2.3 ZIP](https://github.com/sarpertaze/sapifortis/archive/refs/tags/v1.2.3.zip) or [tar.gz](https://github.com/sarpertaze/sapifortis/archive/refs/tags/v1.2.3.tar.gz) from GitHub and extract it into an empty directory. Run the commands below from the extracted project root. Alternatively, clone the release tag.

```powershell
git clone --branch v1.2.3 --single-branch https://github.com/sarpertaze/sapifortis.git sapifortis-123
Set-Location sapifortis-123
```

Archive packaging checks the version and SHA-256 of every listed file against `source-lock.json`. The distribution records the manifest digest and file count. Git commit and clean status are null for archives. This detects missing or changed files, but the bundled manifest does not authenticate the download. Use a Git checkout for development. Release maintainers should stage all intended changes, run `node scripts/lock-source.mjs`, review and stage the updated lock before tagging. Both paths check visual assets before packaging and inside the completed ASAR.

The initial setup downloads dependencies and verifies the Windows Electron archive against [engine-lock.json](../engine-lock.json). The build reads the already imported files under `assets/`. No external Master Kit is needed.

```powershell
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
npm.cmd ci
npm.cmd run verify:engine
npm.cmd run build:native
npm.cmd run prepare:translation
pwsh -NoProfile -File training/bilgeulak/build-worker.ps1 -ProvisionHeaders
pwsh -NoProfile -File tests/services/provision-llama.ps1
pwsh -NoProfile -File tests/services/provision-llama.ps1 -Vulkan
```

The installer excludes the optional MCP executable and Codex plugin. Packaging writes these separately under the distribution’s `agent/` folder. Use `SapifortisMCP.exe` and `sapifortis-codex-plugin-1.3.0-win-x64.zip` for the split distribution. The MCP helper uses the Windows x64 .NET Framework compiler. The Bilgeulak worker build uses pinned llama.cpp headers and the MSVC x64 toolchain. Packaging checks its binary against `training/bilgeulak/worker.lock.json`. Compiler versions can affect the result. See [plugin build and setup](agent/SETUP.md).

The CPU worker is required for packaging. The Vulkan worker is optional. The integrated installer uses the tracked weights in `models/bilgeulak-v1/`. The build verifies them against the pinned hashes before packaging.

## Build and test

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:prototype
npm.cmd start
```

The development launcher and prototype checks use temporary profiles. You can run the type checker, unit tests, and JavaScript build after installing npm dependencies. The desktop application and runtime checks also need the prepared platform components.

## Package the Windows installer

The integrated build adds four translation directions to the core pairs. It creates a fresh signing key for the local model manifest and embeds its public key in the application. The Windows executable remains unsigned. Omit `--local-integrated` from both packaging and verification for the browser-only variant.

```powershell
npm.cmd run package:plugin
npm.cmd run prepare:translation -- en-fr fr-en en-es es-en
npm.cmd run package:win -- --local-integrated
```

The packager writes a separate timestamped directory under `release/<version>/` and prints its location. Use that exact directory for validation. Replace the placeholder with the actual directory before running these commands.

```powershell
$distribution = '<distribution directory>'
npm.cmd run test:package -- "$distribution" --local-integrated
node scripts/smoke-prototype.mjs "--exe=$distribution/win-unpacked/Sapifortis.exe" --bilgeulak-integrated
```

The output includes the unsigned Full installer, `win-unpacked`, `distribution.json`, and `SHA256SUMS.txt`. The installer carries the three core interface languages and seven optional packs. The package verifier checks file sizes, hashes, executable architecture, Electron fuses, and ASAR contents. Installation and removal on Windows require separate acceptance tests. A local build can have a different checksum because the build tools record timestamps and other metadata.

## Headless browser acceptance

Use the unpacked application from the Windows package. The common browser suite drives the real browser controls and checks navigation, tabs, Find, zoom, History, and Bookmarks through local documents.

```powershell
npm.cmd run test:browser:headless -- "--exe=<distribution directory>/win-unpacked/Sapifortis.exe"
npm.cmd run test:media:headless -- "--exe=<distribution directory>/win-unpacked/Sapifortis.exe" --strict-fullscreen
```

The media test requires `ffmpeg` on PATH to generate its local test clip. It records the anonymous public YouTube watch page and the local clip as separate outcomes. With `--local-only`, it runs only the deterministic clip for offline validation. Both suites use disposable hidden windows, write evidence under `evidence/local/`, and keep their functional checks separate from the [performance workloads](../benchmarks/README.md). In hidden mode, the media suite verifies HTML fullscreen and page layout while the Windows window stays hidden.

Run `node tests/platform/run-electron.mjs` for disposable-profile extension and restart checks. Add `--store` to exercise signed Chrome Web Store packages. To review a package in the browser, paste its listing URL into the Extension Hub and choose **Retrieve signed Store package for review**. Installation requires explicit approval.

## PDF Studio

Open **PDF Studio** from the browser menu and select a local PDF. Save web PDFs locally first. Use **Text** to place a line, drag to highlight or draw, and use **Select** to move, recolor, resize text or remove a mark. The bottom bar rotates, moves, inserts, extracts and removes pages. **Ctrl+F** searches the current page, **Ctrl+Z** and **Ctrl+Y** step through edits, and **Ctrl+S** saves a new copy. Save changes before closing the browser. Printing uses only the displayed page.

The editor runs locally. It writes added text and vector graphics directly into PDF pages. Reopened copies show the marks as page content. Editing existing text, OCR and secure redaction are outside this workflow. The viewer supports files up to 2 GiB. Editing and merging support up to 512 MiB of combined input. Signed, encrypted and XFA files have editing restrictions. Password-protected PDFs may require another viewer. Ordinary forms retain their fields on markup saves and have page operations disabled. Reorganizing or extracting pages can discard document-level bookmarks and attachments.

Run `node tests/renderer/pdf-studio.electron.cjs` after the application build to exercise the hidden editor with temporary documents. The test saves its outputs under `evidence/local/pdf-studio`.
