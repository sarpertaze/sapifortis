# Sapifortis Browser local setup

![Sapifortis Browser](../../assets/branding/sapifortis-icon-48.png)

Use the Windows x64 Full installer from the [same release](https://github.com/sarpertaze/sapifortis/releases/tag/v1.1.0-rc.10) as the plugin. The browser version is 1.1.0-rc.10 and the plugin revision is 1.1.0-rc.10.2. Earlier installers with the same browser version may lack Agent Control. Compare the installer and plugin against SHA256SUMS.txt. The browser and both plugin packages contain the same 53-tool MCP helper.

## Install the browser first

1. Save your work and close Sapifortis before installing the matching Windows build. Check the installer and ZIP hashes against the supplied SHA-256 inventory before running either. Follow Windows verification prompts. Do not bypass signing, operating system or organizational restrictions.
2. Start Sapifortis in the intended regular profile. Open **Settings → AI & Integrations → Agent Control → Connected applications**. Choose **Enable local access**. Confirm **Waiting for a client** in the correct window. Keep that window available to review prompts. Private browsing is excluded.

## Install the local Codex plugin

Use **sapifortis-local-1.1.0-rc.10.2-win-x64.zip** for these steps. It includes the local marketplace catalog. The separate **sapifortis-browser-1.1.0-rc.10.2-win-x64.zip** is the portable plugin alone for package review or use inside an existing compatible marketplace. Install one copy only.

From PowerShell in the folder containing the ZIP, run the following after checking the hash. Use a new private destination under your own account. If a previous installation already exists, follow the removal steps before switching builds and choose a fresh folder.

```powershell
$zip = (Resolve-Path -LiteralPath '.\sapifortis-local-1.1.0-rc.10.2-win-x64.zip').Path
Get-FileHash -Algorithm SHA256 -LiteralPath $zip
```

```powershell
$market = Join-Path $env:LOCALAPPDATA 'Sapifortis Agent\1.1.0-rc.10.2'
if (Test-Path -LiteralPath $market) { throw 'Choose a fresh installation folder.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $market)
codex plugin marketplace add "$market"
codex plugin list --available --marketplace sapifortis-local --json
codex plugin add sapifortis-browser@sapifortis-local
codex plugin list --marketplace sapifortis-local --json
```

Confirm the installed entry has version `1.1.0-rc.10.2` and `enabled: true`. Keep the extracted marketplace in place. Restart the desktop client and open a new conversation. Select **Sapifortis Browser** where the client exposes the plugin. Its local ID is `sapifortis-browser@sapifortis-local`. Its MCP server name is `sapifortis`. A native browser picker entry, a tab mention and an `@Sapifortis` shortcut remain unverified.

### ChatGPT desktop

Where local marketplaces are available, open the extracted marketplace folder as the project and restart the desktop application. In Work mode or Codex, look in the Plugins Directory for **Sapifortis Local → Sapifortis Browser**. Install only if this entry is present and your administrator permits local execution. Check the local tool list before attempting the first task. If the marketplace is absent, this client needs support for local marketplaces and stdio execution. The authenticated ChatGPT UI and its installed card require separate acceptance. No account upload, publication or built-in browser registration is part of this setup.

### Standalone MCP alternative

For a client that only supports stdio MCP, extract the portable ZIP to a fresh, trusted per-user folder. Set the absolute command to its `bin\SapifortisMCP.exe` with no arguments. For Codex, from that extracted folder, use the following alternative **only when the plugin is absent**.

```powershell
$helper = (Resolve-Path -LiteralPath '.\bin\SapifortisMCP.exe').Path
codex mcp add sapifortis -- "$helper"
codex mcp get sapifortis
```

This registers the tools alone. Never configure an unsigned replacement executable, a public network listener, credentials or a development command in place of the verified helper.

## Pair and check

A safe first request is “Use Sapifortis Browser to check connection status only. Do not read or change tabs.” This calls `session_status`. To proceed, ask “Connect to Sapifortis Browser and wait for my approval.” Confirm the expected launcher and profile in the Sapifortis permission bar, then choose **Only this time** for one pairing or **Always allow this session** for the same running launcher. Select **Deny** for an unexpected request. Pairing does not grant site access. Approve subsequent scopes separately. For eligible scopes, **Remember for this scope** is also available. Confirm only the intended origin and operation. The browser and the host can both request authorization.

For an independent navigation check, ask “Open https://www.wikipedia.org/ in a new Sapifortis tab, report the final page title, and leave my original tab unchanged.” The client should discover eligible tabs, create a tab, navigate and use the new target for an approved snapshot. Check the destination and title in Sapifortis. If the site redirects or requests consent, check the new origin before permitting any read. Sidebar authorization and navigation must be verified separately.

**Pause** blocks further work. **Resume** requires fresh state. **Stop** ends the connection and cannot undo completed effects. If a result is uncertain, inspect the browser before attempting anything else.

## Bilgeulak

The 53 tools include 13 opt-in Bilgeulak operations. After pairing and enabling access, check `bilgeulak_status` and `bilgeulak_capabilities` before using Help search or command previews. The pilot uses reviewed Help excerpts and fixed command patterns. The package includes no trained model weights. See the [tool definitions](../../src/shared/agent-catalog.ts) and [plugin instructions](../../integration/plugin/skills/sapifortis-browser/SKILL.md).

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

Run from the checkout root on Windows x64 with the repository's Node dependencies, Python 3, the Windows .NET Framework compiler and Codex CLI. These commands generate the single tool registry, compile or reuse the verified helper, stage the two ZIPs and test a temporary installation.

```powershell
node scripts/agent-catalog.mjs
node scripts/build-agent.mjs
node scripts/package-plugin.mjs
node --test tests/agent/plugin.mjs
```

Outputs are in `.cache/agent/` with `plugin-SHA256SUMS.txt` and an expanded `marketplace/`. Regenerate after a helper change. Before delivery compare the browser package's helper to the same inventory. The package test uses a temporary Codex home and an ephemeral local thread to check the installed plugin's metadata and tool catalog. It sends no model turn and never requests pairing. For an additional negative test, with Sapifortis closed set `SAPIFORTIS_PLUGIN_CLOSED_PROBE=1` in the test process environment. That option checks for a running browser or listener before testing the expected `browser_unavailable_or_busy` response to `session_status`.
