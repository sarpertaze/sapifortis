# Build Sapifortis Full for Windows x64

The Full installer bundles all available display language packs and the built-in Bergamot translation assets. Nano, Light, Medium, Pro and Ultra model weights are acquired separately through Model Hub.

## Toolchain

Use Windows x64, Node.js 24 with npm 11, Rust 1.94 or newer with the `x86_64-pc-windows-msvc` target, CMake 3.25 or newer, and Visual Studio 2026 Build Tools with the C++ x64 and ATL components. Building Electron itself also requires Chromium's Windows tooling and storage capacity. [Electron build instructions](https://www.electronjs.org/docs/latest/development/build-instructions-gn) · [Chromium Windows build instructions](https://chromium.googlesource.com/chromium/src/+/main/docs/windows_build_instructions.md)

## Build the patched Electron runtime

Set up a dedicated Electron checkout using the official Electron build instructions. Check out Electron `65f7e8dd3f459b24ea0d923aab5beb614f22133e` under `src/electron` and synchronize its DEPS and upstream patch series. The Chromium base for this release is `042a36984cdc66be17d57c6e7d48e030d00068e4`. Use a dedicated checkout because the script applies project patches to the source in place.

Run from this repository. Set the first two variables to the directories prepared through the Electron instructions.

```powershell
$electronCheckout = 'C:/build/sapifortis-electron'
$depotToolsDirectory = 'C:/build/depot_tools'
./scripts/build-sade-native.ps1 -Checkout $electronCheckout `
  -DepotTools $depotToolsDirectory -DocumentPictureInPicture
```

The script applies the SADE patches in `native/sade`, the upstream Document Picture-in-Picture patch from Electron PR #55912 at `ac983951dfd3aebf0a311b1fa9afd04799cc881d`, and the Sapifortis feature marker. It produces `src/out/SapifortisSADE/dist.zip` under the Electron checkout and prints its SHA-256. [Electron PR #55912](https://github.com/electron/electron/pull/55912)

## Build the browser and Full installer

To match the Full variant with the optional Vulkan backend, acquire `llama-b12977-bin-win-vulkan-x64.zip` from the pinned upstream release. The worker build checks the archive and every staged DLL against `src/main/ai/vulkan-bundle.json`. For a CPU-only local build use `node scripts/build-ai.mjs` in a clean source checkout. [Pinned llama.cpp Windows release](https://github.com/ggml-org/llama.cpp/releases/tag/b12977)

```powershell
$vulkanArchive = 'C:/build/llama-b12977-bin-win-vulkan-x64.zip'
$env:SAPIFORTIS_ELECTRON_DIST = Join-Path $electronCheckout 'src/out/SapifortisSADE/dist.zip'
$env:SAPIFORTIS_PACKAGE_OUTPUT = Join-Path (Get-Location).Path 'release/full-windows-x64'
npm.cmd ci
npm.cmd run typecheck
npm.cmd run build:native
npm.cmd test
node scripts/build-ai.mjs --vulkan-archive $vulkanArchive
npm.cmd run build
node scripts/release-notices.mjs
node scripts/package-win.mjs --profile=full
npm.cmd run test:packaged
```

Use a new output directory for each custom Electron build. The packaging script emits the unsigned installer, the unpacked application, and a distribution manifest with file sizes and SHA-256 fingerprints. The script checks the model-weight and locale inventories, included translation artifacts, native runtime and archive before accepting the package.

The packaged browser fixture exercises a separate temporary profile. To verify Document Picture-in-Picture specifically, pass the unpacked application to the dedicated test.

```powershell
$app = Join-Path $env:SAPIFORTIS_PACKAGE_OUTPUT 'win-unpacked/Sapifortis.exe'
node tests/document-pip.e2e.mjs --packaged --expect-supported "--electron=$app"
```

## Release signing

A public source commit and a traceable build are inputs to signing. Keep the source revision, upstream patch revisions, built Electron archive fingerprint, and final distribution manifest with the release evidence. For SignPath Foundation, project acceptance and verified build origin are separate from local validation. Use test signing to validate the NSIS application, uninstaller and setup sequence before configuring production signing. [SignPath origin verification](https://docs.signpath.io/origin-verification/) · [SignPath Foundation criteria](https://signpath.org/terms)
