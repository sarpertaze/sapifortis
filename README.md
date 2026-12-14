# Sapifortis Browser 1.2.0

**Sapifortis is a Chromium-based browser for Windows 11 x64.** Keep a group of papers together, compare pages side by side, and save the passages you want to revisit. The browser combines everyday navigation with PDF editing, offline translation, and local command assistance.

[Bilgeulak model files](models/bilgeulak-v1/) · [Build on Windows](docs/BUILD-WINDOWS.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md)

## Explore the browser

- **Workspaces and tabs.** Choose horizontal or vertical tabs, pin frequent destinations, and use split view to compare two pages. The side panel keeps bookmarks, history, downloads, notes, translation, AI, sources, and tabs within reach.
- **Research.** Save open articles, including PubMed and arXiv pages. Review available DOI and PMID identifiers, highlight passages, add notes, and generate a bibliography. Save selected sources and notes as a named research session.
- **Reading and documents.** Use Reader Mode for long articles. Translate English to and from Turkish or Swedish offline. Open a local file in PDF Studio to annotate, reorder, or extract pages and save a new copy.
- **Bilgeulak v1.0.** Ask for help or preview browser commands in English, Turkish, Swedish, French or Spanish. Review the affected tabs before confirming an action.
- **Session recovery.** Select tabs from recent sessions, closed windows, or workspace history. Private and isolated tabs stay out of saved recovery records.
- **Automatic performance management.** Inspect active, sleeping, and protected tabs under Resources. Keep a site active when a background connection matters.

| Shortcut | Action |
| --- | --- |
| `Ctrl + K` | Search tabs, bookmarks, history, settings, downloads, workspaces, and commands |
| `Ctrl + Shift + A` | Find a tab by title, address, or group |
| `Ctrl + Shift + T` | Reopen a recently closed tab |
| `Ctrl + 1` through `Ctrl + 8` | Select a tab by position |
| `Ctrl + 9` | Select the last tab |

## Bilgeulak v1.0

The [model](models/bilgeulak-v1/) runs locally. The integrated Windows build packages the Q4_K_M weights, inference worker and offline translation files with the browser. The model proposes structured actions. The browser checks the scope and asks for confirmation. There is no general chat mode.

See the [model card](docs/BILGEULAK-MODEL-CARD.md), [training guide](docs/BILGEULAK-TRAINING.md), [source notices](docs/BILGEULAK-SOURCES.md) and [integrated build instructions](docs/BUILD-WINDOWS.md#package-the-windows-installer).

## Agent Control and MCP

Use the [Windows setup guide](docs/agent/SETUP.md) to pair Sapifortis with a local client. Build a matching plugin with `npm.cmd run package:plugin`.

The [MCP server](integration/mcp) and [plugin](integration/plugin) share a [catalog](src/shared/agent-catalog.ts) of 53 tools. Local access requires browser approval. Optional Bilgeulak tools support Help search and command previews.

## Run from source

The [Windows build guide](docs/BUILD-WINDOWS.md) covers the toolchain, pinned runtime downloads, tests, and installer. The tracked assets are ready to use. You do not need a separate artwork archive.

```powershell
git clone https://github.com/sarpertaze/sapifortis.git
Set-Location sapifortis
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
npm.cmd ci
npm.cmd run verify:engine
npm.cmd run build:native
npm.cmd run prepare:translation
pwsh -NoProfile -File training/bilgeulak/build-worker.ps1 -ProvisionHeaders
pwsh -NoProfile -File tests/services/provision-llama.ps1
npm.cmd run build
npm.cmd start
```

The development launcher uses a temporary profile. For source-only checks, run `npm.cmd run typecheck` and `npm.cmd test` after installing the locked npm dependencies.

## License

Sapifortis code is available under the [MIT License](LICENSE). See [third-party notices](docs/THIRD_PARTY_NOTICES.md) for upstream components and licenses.
