# Privacy Shield and Extension Hub

## Network filtering

Privacy Shield uses Brave's `adblock` 0.13.6 through a Windows x64 Node-API 8 addon. Native compilation and matching run asynchronously on the Node-API worker pool. Only the main process can load the fixed bundled addon. Each browsing session has one `onBeforeRequest` listener. The shell uses a separate session. Popup, navigation, device and permission policies stay in their respective Electron handlers. [adblock crate](https://crates.io/crates/adblock/0.13.6) · [Electron 45.6.1 WebRequest](https://github.com/electron/electron/blob/v45.6.1/docs/api/web-request.md)

The default list, `assets/filters/sapifortis-network.txt` version 2026.12.05.1, contains 27 maintainer-authored network rules for selected advertising and measurement endpoints. Its license is CC0-1.0. The native engine is MPL-2.0 and the bundled NAPI-RS dependencies use MIT. EasyList and EasyPrivacy are outside this distribution. [Filter list license](https://creativecommons.org/publicdomain/zero/1.0/) · [adblock MPL-2.0 source](https://github.com/brave/adblock-rust) · [NAPI-RS source](https://github.com/napi-rs/napi-rs)

The list is packaged as a readable resource with the addon, both outside the application ASAR. Startup checks the LF-normalized list against SHA-256 `c8e9b0d8017d7068ce559b52a25320ec3c2144ed9801335c6e908bf99a9553f5`. Release builds carry the last reviewed local list. List maintenance requires a reviewed repository change to the rules, version and expected digest, followed by the native and Electron fixture tests. Packaged browsing needs no list download, cached remote list or upstream service. The digest detects mismatch with the build and depends on the trustworthiness of the application files.

The current feature covers network request cancellation on HTTP(S) pages. The browser can still navigate directly to a listed site. Rules rely on Chromium's request initiator when available, with frame and active-tab fallbacks. Site recovery uses the top-level hostname and the active profile, so a site toggle applies to its embedded resources. Profile and site counters increase only after the filter replies with cancellation. They stay in memory and are bounded. Cosmetic filters, redirect rules, scriptlets, URL rewriting, a separate cookie-blocking layer and fingerprint resistance are outside this release. Chromium handles cookies through its persistent or ephemeral browsing sessions.

During compilation or native initialization failure, browsing can continue and the shield reports availability separately from the user's enabled setting. Requests without a web source, oversized requests and requests above the worker queue limit may proceed without a filter decision. Matching has a 150 ms response deadline. The shield surfaces when worker congestion causes skipped filtering. It sends no URLs to a filtering service. The browser and installed extensions can still connect to sites and services.

## Extension compatibility

Electron 45.6.1 documents a subset of Chromium extension APIs for unpacked extensions. Sapifortis uses `session.extensions.loadExtension()` on persistent browsing sessions and explicitly disables file access for these installs. Chromium receives extensions only in the chosen profile. The trusted UI and private sessions use different session partitions. [Electron 45.6.1 extension support](https://github.com/electron/electron/blob/v45.6.1/docs/api/extensions.md) · [Electron Extensions class](https://www.electronjs.org/docs/latest/api/extensions-api)

| Capability | Sapifortis policy | Evidence |
| --- | --- | --- |
| Manifest V3 unpacked content scripts | Exact HTTP or HTTPS hosts listed in the manifest review. Limited to local JS and CSS and the standard run timings. | Fixture `Sapifortis Local Marker` 1.0.0 loaded CSS and ran JS at `document_idle` on the loopback host. The validator also accepts `document_start` and `document_end`. |
| `chrome.runtime.id` and `chrome.storage.local` | Available to the fixture with its declared `storage` permission. | Observed in the content script. Identity stayed stable and the storage counter persisted through a second Electron process using the same profile. |
| Profile association and private browsing | Extensions load into a persistent profile selected by the user. | The test's second persistent profile had no loaded extension or marker. An install attempt into its ephemeral profile was rejected. |
| Disable, enable and uninstall | Disable unloads the extension and keeps the managed package. Reload affected tabs after disabling to remove earlier DOM changes. Uninstall unloads and removes the registered managed copy. Chromium controls residual extension storage. | The loopback marker disappeared after disable and page load, returned after enable, and was refused after managed script tampering. Removal deleted the managed files. |
| Additional capabilities | Manifest V2, broad wildcard hosts, extra API permissions, background pages and service workers, extension popups, file access, native messaging and remote package updates are outside this release. | The policy rejected Manifest V2, an added API permission, all-sites access and an out-of-folder script reference in local validation. |
| Direct Chrome Web Store installation | Sapifortis accepts local unpacked folders. Electron's standard extension API excludes Web Store and packed CRX installation. | Documented platform restriction. Testing used the project-owned unpacked fixture. |

The folder review reads a bounded regular-file tree and rejects unsafe paths, links and unsupported file types. The consent gate shows the extension name, version, declared API permission and site patterns. Confirmation copies the reviewed bytes into a content-addressed app data directory. The selected source runs no code during review. Changes in that source after review cannot change the approved copy. Enabled packages are revalidated against their digest before app startup loads them. An altered package requires fresh import approval, and uninstall operates on the managed copy.

The installer controls which manifest capabilities and declared sites can load. It cannot guarantee what JavaScript does on a permitted page. A content script can read or change visible page data on its approved sites, and the app does not provide API-by-API runtime revocation. Treat extension code and its publisher as a trust decision. Folder imports and backup review do not grant installation to downloaded or restored code automatically.

## Reproducible verification

Run in the project directory after installing npm dependencies with the lockfile. Windows x64 needs the MSVC Rust toolchain. The local test execution used Rust 1.94.0, Node.js 24.14.0, Electron 45.6.1 and Chromium 156.0.8078.129.

```powershell
npm run build:native
npm run test:native
node --import tsx --test tests/native-filter.test.ts
node tests/extensions/run-electron-smoke.mjs
```

The Node test exercises the release addon and bundled rule contents with deterministic URLs, without sending network requests. The Electron smoke uses disposable profiles and a loopback-only HTTP service. Its hash-pinned test list drives callback cancellation, real profile and site counters, per-site recovery, the global switch and error reporting for integrity and addon failure. The same Electron smoke verifies manifest and path validation and the extension lifecycle across separate processes. Release installer and application integration checks use the separate application test suite.

A batch query of all 84 registry package versions in the Rust lockfile returned zero indexed advisories on 5 December 2026. [OSV vulnerability database](https://osv.dev/)
