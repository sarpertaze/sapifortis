# Architecture and implementation decisions

## Runtime

```mermaid
flowchart LR
    Shell["Trusted React shell"] -->|Validated preload bridge| Main["Electron main process"]
    Main --> Views["Sandboxed Chromium WebContentsViews"]
    Main --> Sessions["Session profiles and permission policy"]
    Sessions --> Filters["Rust adblock engine via Node-API"]
    Sessions --> Extensions["Vetted Chromium extensions"]
    Main --> Vault["Transactional SQLite vault"]
  Main --> Tools["Downloads, reader extraction, PDF intake"]
  Main --> Models["Optional model and locale stores"]
  Main --> Worker["On-demand llama.cpp worker · private pipes"]
  Main --> Research["Permissioned HTTPS research"]
    Shell --> Pdf["Lazy PDF.js worker"]
```

- Electron 47.0.0-nightly.20261204 pins Chromium 160.0.8193.0. Each window composes one trusted renderer and native browsing views. Saved background tabs begin without WebContents. Explicit unloading releases a background tab's WebContents and restores its URL on selection.
- Vite builds a local React shell. Main and preload are bundled separately with TypeScript and esbuild. The local scheme resolves only the renderer entry and built assets, so remote sites do not share the chrome origin or its IPC bridge.
- The primary window owns saved workspace layouts. Additional normal windows share the selected profile's website data, history, and bookmarks, and keep their own temporary tab layouts. Isolated workspaces use separate persistent Chromium partitions. Private windows use unique in-memory partitions.
- Application state is stored as a validated versioned SQLite snapshot via Electron's embedded Node SQLite runtime. This keeps atomic commits and portable backup independent of Chromium cookies, and avoids querying or copying anyone else's browser profile.
- A modest curated network ruleset runs through the actual Brave `adblock` crate. Filtering switches and exceptions operate on Chromium sessions. The Adaptive Memory Engine governs app-owned caches and connection hints with live settings and Windows memory notifications. The desktop owns one inactivity scheduler and one ordered keep-active quota. The window controller owns the exact view, its visibility and content lifetime. Production keeps automatic website inactivity disabled pending reliable engine eligibility evidence. [Adaptive Memory Engine](ADAPTIVE-MEMORY.md)
- Local migration supports browser bookmark and history formats and user-exported password CSV. Windows verifies the user for history and password transfer. The password store is separate from both Chromium sessions and the portable vault backup. [Local data](local-data.md)
- The Home has independent Web Search and AI views. Browser commands dispatch a fixed action allowlist. AI is off by default. Inference starts in a separate CPU worker on explicit use with an eligible verified local model. The Core browser can start offline without accounts or model weights.
- Ordinary page sessions, the trusted shell, model acquisition and AI research have different boundaries. Model assets use a separate credential-free Chromium session and report its actual single-stream transfer route. Research uses a credential-free HTTPS client that filters and pins the resolved address for this candidate. Profile-scoped consent and request ownership are rechecked during research. The production browser and its normal downloads retain their existing Chromium boundaries.
- The bundled English, Turkish and Swedish UI runs offline. Display locale, website language, supported Chromium spellcheck dictionaries, and AI response language use independent preferences. Optional locale overlays fall back to English for missing keys. Offline page translation requires a separately chosen and verified component.

## Engineering order

Verify navigation and session boundaries, then exercise native filtering, extension compatibility, and vault persistence before release packaging. Run the package checks in the [Windows build instructions](BUILD-WINDOWS.md).

## Version-specific references

Electron's runtime APIs govern navigation, session partitions and extension availability. [Electron 47.0.0-nightly.20261204](https://releases.electronjs.org/release/v47.0.0-nightly.20261204) · [WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view) · [Session](https://www.electronjs.org/docs/latest/api/session) · [Security](https://www.electronjs.org/docs/latest/tutorial/security) · [Extension support](https://www.electronjs.org/docs/latest/api/extensions)
