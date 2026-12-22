# Sapifortis Browser local setup

![Sapifortis Browser](../../assets/branding/sapifortis-icon-48.png)

Use Sapifortis Browser 1.2.4 and the matching Windows x64 plugin. The 53 tools include 40 browser and session tools plus 13 Bilgeulak tools. A clean build can change the MCP executable even at the same version. Compare the browser and plugin helpers by SHA-256 before pairing. The plugin runs locally and has separate permissions from the ChatGPT sidebar.

## Install the browser first

1. Save your work and close Sapifortis before installing the matching Windows build. Check the installer and ZIP hashes against the supplied SHA-256 inventory before running either. Follow Windows verification prompts. Do not bypass signing, operating system or organizational restrictions.
2. For local agent access, download the separate `SapifortisMCP.exe` from the [matching release](https://github.com/sarpertaze/sapifortis/releases/tag/v1.2.4). Verify its SHA-256 against the release. With the browser closed, create `resources\agent` beside `Sapifortis.exe` and copy the verified file there. Windows may require administrator approval. Repeat after upgrading. Adjust the paths below for a custom installation.
3. Start Sapifortis in the intended regular profile. Open **Settings → AI & Integrations → Agent Control → Connected applications**. Choose **Enable local access**. Confirm **Waiting for a client** in the correct window. Keep that window available to review prompts. Private browsing is excluded.

## Install the local Codex plugin

Use **sapifortis-codex-plugin-1.2.4-win-x64.zip**. The ZIP contains the local marketplace and plugin. The steps below copy the separately installed MCP executable into the plugin before registration.

From PowerShell in the folder containing the ZIP, run the following after checking the hash. Use a new private destination under your own account. For an upgrade, keep the previous extracted folder. Check that the registered marketplace contains only this plugin. After verifying the new files, run `codex plugin marketplace remove sapifortis-local` immediately before adding the new source. This switches the dedicated marketplace without revoking browser permissions. If registration fails, add the saved source and reinstall the previous plugin.

```powershell
$zip = (Resolve-Path -LiteralPath '.\sapifortis-codex-plugin-1.2.4-win-x64.zip').Path
Get-FileHash -Algorithm SHA256 -LiteralPath $zip
```

```powershell
$market = Join-Path $env:LOCALAPPDATA 'Sapifortis Agent\1.2.4'
if (Test-Path -LiteralPath $market) { throw 'Choose a fresh installation folder.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $market)
$client = Join-Path $market 'plugins\sapifortis-browser\bin\SapifortisMCP.exe'
$browser = Join-Path $env:ProgramFiles 'Sapifortis\resources\agent\SapifortisMCP.exe'
if ((Get-FileHash -LiteralPath $browser).Hash -ne 'd78e845dfac32f07a894521f251281add39d6879f21be8b7350d28ac13f92e1f') { throw 'Unexpected MCP build.' }
New-Item -ItemType Directory -Path (Split-Path $client) -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath $browser -Destination $client -ErrorAction Stop
if ((Get-FileHash -LiteralPath $client).Hash -ne (Get-FileHash -LiteralPath $browser).Hash) {
    throw 'Install a matching browser and plugin build.'
}
codex plugin marketplace add "$market"
codex plugin list --available --marketplace sapifortis-local --json
codex plugin add sapifortis-browser@sapifortis-local
codex plugin list --marketplace sapifortis-local --json
```

Confirm the installed entry has version `1.2.4` and `enabled: true`. Keep the extracted marketplace in place. Restart the desktop client and open a new conversation. Select **Sapifortis Browser** where the client exposes the plugin. Its local ID is `sapifortis-browser@sapifortis-local`. Its MCP server name is `sapifortis`. A native browser picker entry, a tab mention and an `@Sapifortis` shortcut remain unverified.

### ChatGPT desktop

Where local marketplaces are available, open the extracted marketplace folder as the project and restart the desktop application. In Work mode or Codex, look in the Plugins Directory for **Sapifortis Local → Sapifortis Browser**. Install only if this entry is present and your administrator permits local execution. Check the local tool list before attempting the first task. If the marketplace is absent, this client needs support for local marketplaces and stdio execution. The authenticated ChatGPT UI and its installed card require separate acceptance. No account upload, publication or built-in browser registration is part of this setup.

### Standalone MCP alternative

For a stdio client, use the installed MCP executable with no arguments. In Codex, use this option only if the plugin is absent.

```powershell
$helper = Join-Path $env:ProgramFiles 'Sapifortis\resources\agent\SapifortisMCP.exe'
codex mcp add sapifortis -- "$helper"
codex mcp get sapifortis
```

This registers the tools alone. Never configure an unsigned replacement executable, a public network listener, credentials or a development command in place of the verified helper.

## Pair and check

A safe first request is “Use Sapifortis Browser to check connection status only. Do not read or change tabs.” This calls `session_status`. To proceed, ask “Connect to Sapifortis Browser and wait for my approval.” Confirm the expected launcher and profile in the Sapifortis permission bar, then choose **Only this time** for one pairing or **Always allow this session** for the same running launcher. Select **Deny** for an unexpected request. Pairing does not grant site access. Approve subsequent scopes separately. For eligible scopes, **Remember for this scope** is also available. Confirm only the intended origin and operation. The browser and the host can both request authorization.

For an independent navigation check, ask “Open https://www.wikipedia.org/ in a new Sapifortis tab, report the final page title, and leave my original tab unchanged.” The client should discover eligible tabs, create a tab, navigate and use the new target for an approved snapshot. Check the destination and title in Sapifortis. If the site redirects or requests consent, check the new origin before permitting any read. Sidebar authorization and navigation must be verified separately.

**Pause** blocks further work. **Resume** requires fresh state. **Stop** ends the connection and cannot undo completed effects. If a result is uncertain, inspect the browser before attempting anything else.

## Checking the updated client

Compare the 53 advertised tools with the browser's `toolCount` and version in `session_status`. A running conversation may retain its previous tool list. Start a new conversation in a refreshed client. Preserve other running sessions.

Navigation returns the final origin and a new target when the main document is ready. With `readiness` set to `dom`, images or frames may still be loading. If the browser reports `navigation_timeout` before commit or `document_timeout` after commit, inspect the active tab and current origin before requesting a snapshot. Never replay an uncertain navigation automatically.

## Bilgeulak access and limits

The agent bar has a **Bilgeulak access** shortcut. It opens settings without granting access. An `approval_denied` result can include `bilgeulak_disabled` or `bilgeulak_agent_access_disabled` to identify a missing prerequisite. A denied prompt does not change settings.

After pairing, enable Bilgeulak and **Allow paired agents to request help** only if needed. The browser may ask separately before an operation or disclosure. Status and capability results describe the installed model and translation directions for this build. Missing language support or a disabled model does not authorize downloads. Model management tools from RC10 are retired.

| Task | Tools | Result |
| --- | --- | --- |
| Check readiness | `bilgeulak_status`, `bilgeulak_capabilities` | Installed directions, readiness and supported previews |
| Find a reviewed answer | `bilgeulak_ask`, `bilgeulak_search_help` | Help text or article references |
| Locate a panel or topic | `bilgeulak_find_setting`, `bilgeulak_classify_context`, `bilgeulak_explain_error` | Panel, category or help for a supported error code |
| Plan a command | `bilgeulak_interpret_command`, `bilgeulak_plan_action` | Proposal and confirmation requirements |
| Check a preview | `bilgeulak_preview_action`, `bilgeulak_explain_result` | Counts and a receipt scoped to this pairing. No changes are applied. |
| Translate | `bilgeulak_translate` | Approved short text up to 512 characters with a supported language direction |
| Cancel | `bilgeulak_cancel` | Interrupt the pending Bilgeulak request on this connection |

The [tool catalog](../../src/shared/agent-catalog.ts) also lists excluded operations. Only rows with an exported tool appear in discovery. PDF viewer contents, screenshots, passwords, private windows and general script execution are excluded.

## Recovery and removal

- When the browser is unavailable or busy, confirm that the intended regular profile is unlocked, the browser is running and local access is enabled there. If multiple instances compete, disable local access in the other instance after checking its work. Do not silently switch profiles.
- For a missing helper or an incompatible peer, compare both copies against the build inventory. The browser copy is under `resources\agent\SapifortisMCP.exe` beside the installed application. Replace the mismatched package with a matching verified pair. For a protocol mismatch, update to a supported client and restart it.
- After disconnection, expiry or profile change, request a fresh pairing. For repeated connection failures, disable and re-enable local access. Check **Agent activity** and **Diagnostics** before retrying.
- To remove access, stop work, open **Agent permissions** and choose **Disconnect and revoke all agent permissions**. This clears remembered agent grants for that profile. Then choose **Disable local access** under **Connected applications**.
- For the local Codex marketplace installation, run the commands below. Remove the marketplace only if it still contains just this package. For standalone MCP use `codex mcp remove sapifortis` instead. For an independently installed desktop plugin use that client's uninstall control.

```powershell
codex plugin remove sapifortis-browser@sapifortis-local
codex plugin marketplace remove sapifortis-local
codex plugin marketplace list
```

Restart the client and confirm that the plugin and its server are absent in a new conversation. The extracted source folder can be archived separately. Preserve browser data and other plugins. To roll back, use a previously verified matching pair or leave local access disabled.

## Reproduce the packages

Run from the checkout root on Windows x64 with the repository's Node dependencies, Python 3, the Windows .NET Framework compiler and Codex CLI. These commands generate the single tool registry, compile or reuse the verified helper, stage three ZIP variants and test a temporary installation.

```powershell
node scripts/agent-catalog.mjs
node scripts/build-agent.mjs
node scripts/package-plugin.mjs
node --test tests/agent/plugin.mjs tests/agent/transport.mjs
```

Outputs are in `.cache/agent/` with `plugin-SHA256SUMS.txt` and an expanded `marketplace/`. Regenerate after a helper change. Before delivery compare the installed helper to the same inventory. The package test uses a temporary Codex home and an ephemeral local thread to check the installed plugin's metadata and tool catalog. It sends no model turn and never requests pairing. For an additional negative test, with Sapifortis closed set `SAPIFORTIS_PLUGIN_CLOSED_PROBE=1` in the test process environment. That option checks for a running browser or listener before testing the expected `browser_unavailable_or_busy` response to `session_status`.

The Windows packaging script stages the release ZIP and two developer ZIPs, the matching standalone MCP and checksums under `agent/` in each new Full distribution. Install the matching MCP executable before the journey test. To test the integrated build in a hidden temporary browser profile, use the following command. The optional `--search` check sends a public astronomy query to Bing. Omit it for the other 52 tools. Omit `--local-integrated` for a build without a bundled model.

```powershell
node tests/agent/journey.mjs "$env:ProgramFiles\Sapifortis\Sapifortis.exe" --local-integrated --recovery --search
```

## Historical source decisions

Checked 12 December 2026 using Codex CLI 0.177.1.

- [Package your plugin](https://developers.openai.com/plugins/build/plugins) documents root Agent Plugins 1.0 manifests, OpenAI presentation fields and local marketplaces. The installed host requires a contained `./bin/SapifortisMCP.exe` command. It rejected the initial placeholder-prefixed executable path even though CLI installation succeeded. The plugin root placeholder remains valid for the working directory.
- [Submit desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only) describes bundled local MCP execution and the organization allowlist prerequisite for public submissions. Eligibility has not been established.
- [Codex MCP](https://developers.openai.com/codex/mcp/) describes standalone stdio registration. Client-specific support must be checked separately.
- [MCP lifecycle](https://modelcontextprotocol.io/specification/2026-07-28/basic/lifecycle) describes fallback to legacy initialization. This Codex build failed the initial modern discovery exchange. The helper now returns method-not-found for that probe and negotiates legacy initialization. The Codex app-server exposed 53 tools from the installed revision in a temporary profile. The earlier 40-tool build also demonstrated the unavailable status without a browser listener. This check does not establish a paired browser session.
