# Sapifortis Browser

Sapifortis v1.0.0 is a local-first Chromium browser for Windows 11 x64. Its interface supports English, Türkçe, and Svenska in **Settings → Browser preferences → Language**. The browser saves the selection and sends the matching language preference to sites in its browsing sessions. Windows-provided dialogs follow system language where Windows controls the labels.

## Run from source

Install Node.js 24 with npm 11, Rust 1.94 with the Windows MSVC x64 target, and Visual Studio Build Tools with the C++ x64 workload. Run these commands from the project directory in PowerShell. See [Windows build instructions](docs/BUILD-WINDOWS.md) for the patched Electron runtime and the Full installer.

```powershell
npm.cmd ci
npm.cmd run build:native
npm.cmd run build
npm.cmd start -- --temporary-profile
```

Omit `--temporary-profile` to use the regular development profile under `%LOCALAPPDATA%\Sapifortis Dev`. Packaged builds use `%LOCALAPPDATA%\Sapifortis`. A temporary profile is a separate disposable directory in the Windows temp folder. Private windows use in-memory Chromium partitions. Explicitly saved files and bookmarks can outlast a private window.

Build the optional local AI worker for source runs with `node scripts/build-ai.mjs`. The script requires CMake 3.25 or newer and Visual Studio C++ x64 Build Tools. It verifies and builds a pinned llama.cpp source archive. The Windows packaging command builds and bundles the worker. Model files are selected and downloaded separately in the browser.

[Home and local AI](docs/LOCAL-AI-AND-HOME.md) covers model setup, widgets, profile behavior and the local runtime.

## Verify and package

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:native
npm.cmd run test:e2e
node tests/extensions/run-electron-smoke.mjs
node tests/productivity/run-electron-smoke.mjs
node benchmarks/home-v1.mjs after
npm.cmd run package:win
npm.cmd run test:packaged
```

The default packaging command writes the Core NSIS installer to `release/<version>/Sapifortis-Setup-<version>-x64.exe`. It requests Windows administrator approval and installs to `C:\Program Files\Sapifortis Browser` on a standard Windows configuration. Launch Sapifortis from the Start menu after setup. The unpacked app needs its sibling runtime files. Local installer builds are unsigned. The [Full build steps](docs/BUILD-WINDOWS.md) include the patched Electron runtime and install all interface language packs. AI model weights are acquired separately from Model Hub after installation.

## Browser controls

- Use `Ctrl+L` to focus the address bar, `Ctrl+T` for a new tab, `Ctrl+Shift+T` to reopen a tab, `Ctrl+Shift+N` for a private window, and `Ctrl+F` to find in a page.
- Start-page commands include `/help`, `/history`, `/downloads`, `/workspace Personal`, and `/theme nordic`. They operate inside the browser.
- Open a saved PDF from PDF Studio. Open Reader Mode from a readable page. The Downloads panel reflects real transfers, with pause or resume where the transfer supports it.
- **Settings → Connections and downloads** selects the engine and can set an average speed target for each new HTTP(S) download. The speed target starts off. The patched Electron build supplies the native SADE engine.
- The Extension Hub accepts a vetted subset of user-selected unpacked extensions. The [compatibility notes](docs/privacy-extensions.md) describe the subset and tested fixture.
- Use Local Backup in settings to export and restore selected browser data. [Local data and productivity](docs/local-data.md) details exclusions and rollback behavior.
- This checkout uses the fixed Epic Light browser profile. Home keeps its optional static background without animation. General website auto inactivity remains unavailable in the standard build. [Performance settings and tab behavior](docs/ADAPTIVE-MEMORY.md)

## Maintenance

Track [Electron's supported releases](https://releases.electronjs.org/). For maintenance, update pinned versions and lockfiles, rerun the checks above, inspect the packaged fuses and assets, and distribute a newly verified installer. An ordinary upgrade uses the same application identity and profile directory. There is no hosted update service. Review [SECURITY.md](SECURITY.md) and the [architecture record](docs/ARCHITECTURE.md) before changing browsing or persistence boundaries.

## License

Sapifortis source code and original project assets are available under the [MIT License](LICENSE). The [third-party notices](docs/THIRD-PARTY-NOTICES.md) identify components and inputs that retain their own licenses.
