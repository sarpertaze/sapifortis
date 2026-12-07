# Sapifortis engineering instructions

Build Sapifortis as a Windows x64 Electron browser with a TypeScript shell and targeted Rust functionality. Use the approved artwork in `assets/branding/sapifortis-logo-master.png` and the architecture in [the project documentation](docs/ARCHITECTURE.md) as references. Ship the first version's interface in English, Turkish, and Swedish.

- Keep Chromium's sandbox, context isolation, web security, and certificate validation enabled. Give untrusted web views their own sessions and no preload bridge.
- Keep the dedicated local UI scheme and IPC authorization narrow. Validate requests in main before browser, file, extension, or native operations.
- Treat themes, extensions, backup files, downloaded files, and web content as untrusted. Require the user's choice for local file access and explicit consent for restoring data or enabling extension code.
- Keep workspaces and profiles distinct. Use isolated temporary profiles in tests and exclude private browsing and credentials from the portable backup.
- Keep AI access through ordinary sites and compatible extensions. Keep runtime features local and initialize expensive tools on demand.
- Verify behavior with deterministic local fixtures first. Publish, sign, install, register system settings, or migrate an existing protected profile only after authorization.
- Document gaps and release gates with evidence. A built installer and an executed installation are distinct validation steps.
