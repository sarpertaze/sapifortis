# Sapifortis architecture

The browser uses the official Electron build pinned in [engine-lock.json](../engine-lock.json). The main process hosts the local React interface and separate Chromium views for web content.

| Area | Source | Responsibility |
| --- | --- | --- |
| Application | [src/main/index.ts](../src/main/index.ts) | Profile directories, application startup, and window lifecycle |
| Browser platform | [src/main/platform](../src/main/platform) | Sandboxed website views, sessions, navigation, extensions, recovery, and tab lifecycle |
| Browser services | [src/main/services](../src/main/services) | Data storage, downloads, research, translation, and local models |
| Interface | [src/renderer](../src/renderer) | Browser controls, panels, pages, and PDF Studio |
| Bridge | [src/preload](../src/preload) and [src/shared](../src/shared) | Local interface bindings and shared request types |
| Native module | [crates/privacy-shield](../crates/privacy-shield) | Rust filtering and Windows consent integration |
| Packaging | [scripts](../scripts) and [build](../build) | Runtime provisioning, bundling, NSIS installer, and verification |

## From sources to the application

The build uses esbuild for the main process, preload, and translation worker. Vite produces the renderer bundle. The Windows packager combines these outputs with the verified runtime, native module, translation data, model workers, language packs, and license notices. It records their identities in the distribution directory.

## Data boundaries

The trusted shell loads from `sapifortis://app`. Website views use separate browser sessions and do not receive the shell bridge. Keep profile data, temporary test profiles, and build output out of the source tree. See [Security](../SECURITY.md) and the [build guide](BUILD-WINDOWS.md).
