# Sapifortis 1.0.0 Home and local AI

## Use Home and configure AI

Home opens in Web Search on new profiles. You can choose a provider next to the search field. This uses the same default provider as the address bar. Calculator, Offline Translator, Clock and Date, and Add Widget start visible on regular Home. Calculator and Clock use local data. The Translator uses Mozilla Bergamot and installed language pairs. Add Widget opens the Chrome Web Store homepage in a new tab for optional browsing. Use **Customize Home → Home widgets** to toggle individual cards. Use the Terminal control for existing browser commands. Search and Terminal each have their own input.

Open **Sapifortis AI** from Settings to configure local AI. First-use setup can finish offline with AI disabled and no models. **Model Hub** lists five curated tiers, the local registry, explicitly requested Hugging Face results and available download actions. Ultra requires a separate download from Model Hub after onboarding and an explicit model selection. Enable browser-data components separately and approve the context for each request. Regular profiles retain research preferences by Chromium profile. Private windows keep the AI routes closed.

**Language Manager** shows the display locales and the status of any optional packages. Preferred website language, spellcheck and AI response language have separate controls. Core and Smart contain the three core locales. Full includes seven optional dictionaries with per-key English fallback. A configured and trusted distributor is required to acquire signed packs independently.

**Settings → Language Manager → Offline translation** lists a separate set of translation languages. Windows packages bundle English, Turkish and Swedish. German, French, Spanish, Portuguese, Russian, Arabic, Simplified Chinese, Italian, Dutch and Polish can be downloaded individually. The widget and the offline page translation tool use one direct model for a route to or from English. Other language combinations translate locally in two steps through English. Downloads can be completed in either order and the browser verifies each artifact before use.

The toolbar opens the AI sidebar alongside a page. Home and the sidebar share the draft and response for the current tab and workspace. A website selection can be copied into the sidebar using its context menu when an appropriate component and model are available. Review the draft and submit it explicitly. Review and apply any proposed browser action separately. Switching to another tab or workspace clears the previous scope's AI session.

| Tier | Model | Quantization | Weight file |
| --- | --- | --- | ---: |
| Nano AI | Gemma 3 270M IT | Q4_K_M | 253,114,880 bytes |
| Light AI | Qwen3.5-0.8B | Q4_K_M | 532,517,120 bytes |
| Medium AI | Qwen3.5-2B | Q5_K_S | 1,489,112,160 bytes |
| Pro AI | Qwen3.5-4B | Q5_K_S | 3,256,412,128 bytes |
| Ultra AI | Qwen3.8-27B | UD-IQ2_XXS | 7,206,043,648 bytes |

Ultra uses Fast text generation. Sapifortis recommends 16 GB of system memory for Ultra and checks the machine's available resources when loading each model. The model weights are separate downloads. The optional image projector is specific to Pro and requires its own verified file. [Local AI runtime and pinned artifacts](LOCAL-AI-RUNTIME.md)

Use Light, Medium, Pro or a manually selected Ultra for general questions. Nano serves the AI Browser Controller, Smart Tab Manager and AI Bookmark Organizer. In the Browser Controller, Nano can provide short local instructions for finding Settings, Tabs, Bookmarks, History, Downloads and Resource Monitor. It proposes opening the relevant panel and waits for Apply. Adjust the settings from the panel.

## Home data and migration

The SQLite vault retains the existing search provider and custom widget order, visibility and spans. Profiles with the previous stock widget layout receive the new default layout. Missing default widgets appear alongside an existing custom layout. Additional widgets appear when enabled in Customize Home. Home widgets use the shell's existing state subscription. The clock schedules minute updates while visible. The performance widget requests an explicit sample through the built-in resource monitor. Data widgets request capped lists from the current profile. Isolated workspaces save their own Home preferences, shortcuts, and notes. Private Home shows no widgets, profile history, recently closed tabs, or notes. The portable backup continues to export the shared Home layout and shortcuts according to the established backup scope. AI authorization, model files and conversations stay outside portable backups.

## Runtime and authorization

Electron main owns model state and authenticates the exact Sapifortis shell frame before validating requests. The shared CPU worker runs one model at a time and takes inference input over private standard I/O pipes. Web pages and ordinary extensions have no AI bridge. Model files are downloaded over HTTPS from the pinned registry and allowlisted redirects. The download manager validates the expected byte count and SHA-256 before installing an artifact. Stored artifacts are verified before loading. Partial downloads can resume when the distributor supports byte ranges. The repair operation targets the same artifact revision. Model data is stored under `ai/models` in the active Sapifortis data directory.

Only explicit requests or the Model Hub's explicit Load action start the worker. Sapifortis stops inference when the requesting tab changes, AI is disabled, the browser suspends or the native memory monitor reports low memory. The browser keeps one automatic resource configuration. The CPU worker uses a private pipe protocol and runs under the desktop user's Windows account. A Windows Job Object bounds worker commit; filesystem and network confinement under AppContainer remain separate release gates.

Browser control accepts a fixed set of panel names. Tab categorization accepts a bounded group label for the active tab. Both require a separate Apply action and expire. Page summarization reuses Reader Mode's visible article extraction. History uses matching titles and hostnames from the requesting profile. Research queries are based on the user's submitted text, with visible mode, source records and retrieval issues. Light Quick Search shows one source and uses up to two requests within the profile budget. The second request can retrieve PubMed metadata or run a Wikipedia fallback. If synthesis fails after retrieval, the source remains available as a quoted excerpt or a record title. Research does not receive browser context or conversations. Its URL field is for a specific user-entered HTTPS destination allowed by the network policy.

## Build and verify

Build the CPU worker with `node scripts/build-ai.mjs` from the app root before building or launching a development candidate with AI. The build verifies a pinned llama.cpp archive. The Windows installer packages the executable and its notices. See the [project README](../README.md) for the complete toolchain and packaging commands. Run `npm.cmd run typecheck`, `npm.cmd test` and `npm.cmd run test:e2e` with a temporary profile. [Pinned llama.cpp source](https://github.com/ggml-org/llama.cpp/tree/1579b02545274244eb159d204218d8dfab37baf0)
