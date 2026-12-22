<p align="center"><img src="assets/branding/sapifortis-icon-128.png" width="88" alt="Sapifortis"></p>

# Sapifortis Browser 1.2.4

**A browser for the work that starts after you find a page.**

A footnote sends you to a second paper. A chart in the appendix raises a question. By the time you find the answer, the most useful thing on your screen is a single sentence buried somewhere in twelve tabs.

Sapifortis keeps that sentence connected to its source. Compare a paper with its references, mark up a PDF, and save a set of sources with your notes. When you come back, you can pick up the argument where you left it.
[▶ Watch the Official Sapifortis Browser Trailer in 4K](https://www.youtube.com/watch?v=KhonI85XZkY)

**[Windows 11 x64 · Full installer](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/Sapifortis-Full-Setup-1.2.4-x64.exe)**  |  **[Android V40 · ARM64](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/Sapifortis-Mobile-1.0.0-gecko.40-arm64-v8a.apk)**  |  **[Android V40 · x86_64](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/Sapifortis-Mobile-1.0.0-gecko.40-x86_64.apk)**

[Release notes](https://github.com/sarpertaze/sapifortis/releases/tag/v1.2.4) · [Mobile browser](#sapifortis-mobile-for-android) · [Build for Windows](docs/BUILD-WINDOWS.md)

The Windows build includes Bilgeulak v1.0, offline translation data and encrypted profile backups. The Windows installer is unsigned. The 1.2.4 installer is 388.04 MiB. Check the [SHA-256 inventory](SHA256SUMS.txt) before installing.

Windows 1.2.4 fixes a problem that could turn interactive ChatGPT responses into plain text in a regular tab. You can use the controls in an interactive diagram without switching browsers.

**Optional agent downloads** · [MCP executable](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/SapifortisMCP.exe) · [Codex plugin ZIP](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/sapifortis-codex-plugin-1.2.4-win-x64.zip) · [Setup guide](docs/agent/SETUP.md)

## Sapifortis Mobile for Android

**Sapifortis Mobile V40** · Android 10 or later · Download the APK that matches your device.

- [ARM64 APK](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/Sapifortis-Mobile-1.0.0-gecko.40-arm64-v8a.apk) · 265.09 MiB · Most recent Android phones and tablets
- [x86_64 APK](https://github.com/sarpertaze/sapifortis/releases/download/v1.2.4/Sapifortis-Mobile-1.0.0-gecko.40-x86_64.apk) · 299.04 MiB · Compatible x86_64 devices and emulators

**New in V40.** Debugging is disabled in both release APKs. When you update a Windows profile archive on Android, unchanged history entries keep their original page titles.

Sapifortis Mobile uses Mozilla GeckoView and offers ten interface languages. Open the **⋮** menu on a web page to switch just that tab to **Desktop site**, save a bookmark, or search your bookmark folders. **History**, **Bookmarks** and **Local AI** share the first row of tools. When a site opens a sign-in window, you can close it to return to the original tab.

To bring a Windows profile to Android, open **⋮ → Sync profile → Restore → Restore from file**. Select your encrypted `Sapifortis-Profil.7z`, enter its password and review the categories before you confirm. You can transfer bookmarks and folders, history, open tabs and the theme. Passwords and form data are separate opt-ins. Transfers are manual.

**Address suggestions.** Type in the address bar to see matching bookmarks and history. Keep typing to replace the highlighted suggestion, or tap **Go** to accept it. The address bar, PDF Studio and Downloads follow your chosen theme.

To save a PDF, tap **Download** in the viewer and confirm the file name and site. Open **⋮ → Downloads** using the down arrow at the top of the menu. Search by name, filter by file type or tap a PDF to open it in PDF Studio.

**Updating from V39.** Both APKs use the same development signing certificate as V39. Check the file against the [SHA-256 inventory](SHA256SUMS.txt), then open it and choose **Update**. Keep your existing installation in place. On Android 16, both variants retained the open tab count, a saved bookmark and browsing history in emulator tests. ARM64 ran through a translation layer. Physical phones were not tested in this release check.

## Profile backups

Install 64-bit 7-Zip in its standard Windows location. Open the profile menu and choose **Create profile file**. Enter an 8–38 character password twice. Punctuation is allowed. Emoji are excluded. Keep your password safe.

- **Update profile** saves the latest data to the same local `Sapifortis-Profil.7z` file. **Delete local file** asks for confirmation and keeps both the browser data and the Drive copy.
- **Upload to Drive** copies the last saved archive to `Sapifortis Yedekleri` in Google Drive for desktop. Check the desktop client for upload progress.
- **Web ↗** opens Google Drive in a new tab and selects the archive in File Explorer. Drag it into the intended Drive folder yourself. This option works without the desktop client.
- **Restore from Drive** reads the desktop folder and asks for confirmation before replacing data. For a manual web upload, keep the same folder and filename to use this option later.

Transfers are manual. Page, site, tab and interface zoom stay on the current device. Passwords and form data are separate opt-in categories and require Windows verification.

[Turkish instructions](docs/SAPIFORTIS-SYNC-SETUP.tr.md) · [Archive format](docs/SAPIFORTIS-SYNC-PROTOCOL.en.md)

## Page controls

Right-click an image to copy it, inspect its dimensions or save the original. If the image is also a link, open the **Link** submenu to work with the destination separately. Right-click selected text to search or send it to the offline translation panel. The menu follows the selected interface language, including the seven optional languages.

Use **−** and **+** in the address bar to adjust page zoom from 50% to 250%. Click the percentage to return to 100%. The same setting is available from the browser menu, the page context menu and the keyboard. Each profile remembers the zoom for each web origin and each local HTML file across restarts. Private and guest windows do not save these choices.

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
npm.cmd run prepare:translation -- en-fr fr-en en-es es-en
pwsh -NoProfile -File training/bilgeulak/build-worker.ps1 -ProvisionHeaders
pwsh -NoProfile -File tests/services/provision-llama.ps1
npm.cmd run build
npm.cmd start
```

The development launcher uses a temporary profile. For source-only checks, run `npm.cmd run typecheck` and `npm.cmd test` after installing the locked npm dependencies.

## License

Sapifortis code is available under the [MIT License](LICENSE). See [third-party notices](docs/THIRD_PARTY_NOTICES.md) for upstream components and licenses.
