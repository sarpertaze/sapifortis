# Security model

Report suspected vulnerabilities privately to the maintainer. Include the affected version, observed behavior, and reproduction steps using a disposable profile. Keep credentials, browsing history, and sensitive page content out of reports and test logs.

## Browser boundaries

- The [browser platform](src/main/platform/index.ts) creates sandboxed website views with context isolation and web security enabled. Node integration is disabled in website views.
- The [local shell](src/main/shell-protocol.ts) uses a dedicated origin and a content security policy. Keep privileged actions behind the shell bridge and validate them in the main process.
- Use the browser's permission prompts to review access for websites and extensions. Treat extension code, PDFs, themes, imports, and web content as untrusted.
- Persistent recovery records exclude private and isolated pages. Recovery omits URL queries and fragments. Files saved explicitly to disk can outlast a browsing session.
- Research requests to local AI require a preview and explicit approval for the selected content. Use disposable data when testing profile and model boundaries.
- The [packager](scripts/package-win.mjs) verifies runtime inputs and configures Electron fuses. The [package verifier](scripts/verify-package.mjs) checks the resulting distribution.

See the [Windows build instructions](docs/BUILD-WINDOWS.md) for the pinned toolchain, local checks, and package validation.

## Optional local agents

Starting with Sapifortis 1.2.3, the Windows installer excludes the MCP executable and Codex plugin. Verify each download against [SHA256SUMS.txt](SHA256SUMS.txt) for the matching release before installation. The 1.3.0 executables are unsigned.

Follow the [pairing guide](docs/agent/SETUP.md). Check the requesting application and active profile before pairing. Review each requested scope separately. If the MCP copies differ, stop and verify the download before reconnecting.
