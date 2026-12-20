<p align="center"><img src="assets/branding/sapifortis-icon-128.png" width="88" alt="Sapifortis"></p>

# Sapifortis Browser 1.3.0

**A Windows browser for the work that starts after you find a page.**

A footnote sends you to a second paper. A chart in the appendix raises a question. By the time you find the answer, the most useful thing on your screen is a single sentence buried somewhere in twelve tabs.

Sapifortis keeps that sentence connected to its source. Compare a paper with its references, mark up a PDF, and save a set of sources with your notes. When you come back, you can pick up the argument where you left it.
[▶ Watch the Official Sapifortis Browser Trailer in 4K](https://www.youtube.com/watch?v=KhonI85XZkY)

**[Download for Windows 11 x64](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.3/Sapifortis-Full-Setup-1.3.0-x64.exe)** · [Verify your download](https://github.com/sarpertaze/sapifortis/releases/tag/v1.2.3) · [Build from source](docs/BUILD-WINDOWS.md) · [Code signing policy](docs/CODE-SIGNING-POLICY.md)

The free, open-source Full installer includes **Bilgeulak v1.0**, the local command model, and offline translation data. The 1.3.0 installer is **unsigned**. Windows may display a warning. Check the SHA-256 on the release page before installing.

**Optional agent downloads** · [MCP executable](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.3/SapifortisMCP.exe) · [Codex plugin ZIP](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.3/sapifortis-codex-plugin-1.3.0-win-x64.zip) · [Installation guide](docs/agent/SETUP.md)

The browser runs independently. For a standalone MCP client, add the MCP executable. For Codex plugin support, download both optional files.

## Profile backups

The **v1.2.3** release tag now points to **1.3.0**. Download a fresh copy of the installer and matching plugins.

Install 64-bit 7-Zip in its standard Windows location. Open **Profiles → Back up now** and enter a password of 8–38 characters twice. Punctuation is allowed. Emoji are excluded. Select a folder on your computer, a USB drive or a desktop cloud drive. Choose **Restore** to preview the archive with the same password. Keep the password safe.

Use **Sync now** to merge changes manually. Optional automatic versions stay on the PC. Your desktop storage client may upload files you save to a synced folder. [Setup guide in Turkish](docs/SAPIFORTIS-SYNC-SETUP.tr.md)

## Page controls

Right-click an image to copy it, inspect its dimensions or save the original. If the image is also a link, open the **Link** submenu to work with the destination separately. Right-click selected text to search or send it to the offline translation panel. The menu follows the selected interface language, including the seven optional languages.

Use **−** and **+** in the address bar to adjust page zoom from 50% to 250%. Click the percentage to return to 100%. The same setting is available from the browser menu, the page context menu and the keyboard. Each profile remembers the zoom for each web origin and each local HTML file across restarts. Private and guest windows do not save these choices.

## Local profile history and manual sync

In **Settings → Profiles → Devices and sync**, a linked profile can keep up to ten encrypted local versions. Changes are saved every five minutes by default and on exit. You can change the interval, turn it off, save immediately or preview a category before restoring it. Password snapshots reuse the last Windows-approved copy.

To transfer zoom preferences, select **Site zoom** and review the changes on both updated PCs. Older zoom preferences become available as you revisit each site or local HTML file. Transfers start only when you request them. See the [Windows setup guide](docs/SAPIFORTIS-SYNC-SETUP.tr.md) and [sync format](docs/SAPIFORTIS-SYNC-PROTOCOL.en.md).

## From a question to a bibliography

1. **Make room for the comparison.** Put a project in its own workspace. Pin the pages you return to, choose a horizontal or vertical tab strip and open two pages side by side. Keep the original claim in view as you read the source.
2. **Collect the evidence.** Open **Research workspace** from the command panel. Select the articles you want to keep, including PubMed and arXiv pages. Check any DOI or PMID the browser finds before you cite a paper.
3. **Record why it matters.** Highlight a passage and add a note. A sentence like “The follow-up ended at six months” can save you a second trip through the methods section.
4. **Return to the question.** Save selected sources and notes as a named research session. Generate a bibliography when you are ready to write and check the entries against the originals.

## Read across pages, files and languages

Open a local HTML page with **Ctrl+O**, drop an .html or .htm file onto the window, or paste a file:/// address into the address bar. Windows can also open these files with Sapifortis. Each document opens in a separate temporary tab, including when the browser is already running.

Self-contained maps, simulations and videos work offline. The viewer also supports local scripts, styles, images and media in the document folder and its subfolders. It blocks remote resources and access to the rest of the file system. For projects that depend on a remote service or a CDN, use a local development server.

Use **Reader Mode** for a long article and switch back to inspect the original layout. Translate text offline between English and Turkish or Swedish. Open a local document in **PDF Studio** to search, highlight, add text, draw, rotate, reorder or extract pages. Save a separate copy to keep the source document intact.

The browser has ten interface languages. English, Turkish and Swedish are built in, and the Full installer includes seven more interface packs for offline activation. Interface language, page translation and Bilgeulak commands have separate coverage.

## Bring a page into a private conversation

Open **Local AI** on a new tab or in the side panel. Start with a passage you want to understand. Select it, choose **Explain**, and add a question of your own. Sapifortis puts the text in an editable draft so you can decide what to send. In PDF Studio, try **Summarize PDF** and check the answer against the original. Long documents are sampled and marked as excerpts.

Choose **Manage models** to review the license and download size, import a compatible GGUF file, or check available memory. **Light AI, Medium AI, Pro AI, Pro AI Q6_K and Ultra AI** are optional. Select one yourself, let Sapifortis choose from installed models, or ask for confirmation before switching. Medium AI supports PNG input with its matching projector.

Once installed, models run on your computer using the CPU or a compatible Vulkan GPU. Saved conversations are encrypted by profile. Choose **Temporary chat** to keep a conversation out of history. You can also export a conversation to a readable Markdown file. Model searches and downloads use the network. Prompts stay on your device.

## Meet Bilgeulak v1.0

Bilgeulak is a small local assistant for two jobs. It finds reviewed Sapifortis help and interprets supported browser commands. The browser checks a proposed action and shows a preview before you decide whether to proceed. For a first try, choose your input language and ask to open settings.

| Input language | Try this |
| --- | --- |
| English | Open settings |
| Turkish | Ayarları aç |
| Swedish | Öppna inställningar |
| French | Ouvre les paramètres. |
| Spanish | Abre la configuración. |

For a command such as **“Close other tabs”**, inspect which tabs would close and which would stay open. Cancel if the scope is wrong. Language interpretation can miss an exception. Bilgeulak is designed for browser tasks and has no general chat mode.

<details>
<summary>How the local model works</summary>

The browser combines language-specific interpretation, offline translation and one English model. The 62,927,616-parameter model runs in a local worker using a 41.1 MB Q4_K_M file. The browser validates the proposal and retains control over execution. The Full installer already contains the weights.

[Model files](models/bilgeulak-v1/) · [Architecture and evaluation](docs/BILGEULAK-MODEL-CARD.md) · [Training guide](docs/BILGEULAK-TRAINING.md) · [Source credits](docs/BILGEULAK-SOURCES.md)

</details>

## Keep a busy window manageable

Use the side panel to switch between bookmarks, history, downloads, notes, translation, sources and open tabs. Under **Resources**, see which tabs are active, sleeping or protected. Choose **Keep this site active** for a dashboard that needs a continuous connection.

**Session recovery** lets you choose tabs from recent sessions, closed windows and workspace history. Private and isolated tabs stay out of saved recovery records. A research session keeps selected evidence together, while session recovery helps you reopen pages.

| Shortcut | Action |
| --- | --- |
| `Ctrl + K` | Search tabs, bookmarks, history, settings, downloads and commands |
| `Ctrl + Shift + A` | Find a tab by title, address or group |
| `Ctrl + Shift + T` | Reopen a recently closed tab |
| `Ctrl + 1` through `Ctrl + 8` | Select a tab by position |
| `Ctrl + 9` | Select the last tab |

## Connect an agent with your approval

**Agent Control** lets a compatible local client ask Sapifortis for access over the Model Context Protocol (MCP). Pair the client and review the requested access in the browser. Bilgeulak tools can look up help, interpret a command and preview its scope. For example, an agent can check how many tabs a proposed action would affect. A preview grants no permission to make the change.

The [MCP server](integration/mcp) and [plugin](integration/plugin) share a [catalog of 53 tools](src/shared/agent-catalog.ts). See the [pairing guide](docs/agent/SETUP.md) for setup and controls.

## Privacy, security and builds

Local model inference and offline translation work on your computer. Visiting websites, requesting online metadata and refreshing connected widgets can contact external services. Read the [privacy policy](docs/PRIVACY.md), [security model](SECURITY.md) and [browser architecture](docs/ARCHITECTURE.md).

The [Windows build workflow](.github/workflows/windows-installer.yml) starts manually. It produces an unsigned installer by default. [Signing setup](docs/SIGNING-SETUP.md) describes the separate approval process.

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
