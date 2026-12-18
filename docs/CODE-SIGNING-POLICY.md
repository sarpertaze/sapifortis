# Code signing policy

**Sapifortis Browser 1.2.3 is unsigned.** An application to the SignPath Foundation is pending. No certificate or signed build is claimed. The model manifest inside the browser has its own integrity check. That check does not authenticate the Windows installer.

## Scope and responsibility

This policy covers the outer Sapifortis Full Windows x64 installer, including its bundled Bilgeulak resources. It excludes standalone model files, plugins, helpers and upstream executables. The project will obtain confirmation that the installer configuration is eligible before requesting a production signature.

| Role | Responsible maintainer | Duties |
| --- | --- | --- |
| Author | [Sarper Hikmet Taze](https://github.com/sarpertaze) | Maintain the source, dependency locks and build configuration. |
| Reviewer | [Sarper Hikmet Taze](https://github.com/sarpertaze) | Review contributions, dependencies and release changes. |
| Approver | [Sarper Hikmet Taze](https://github.com/sarpertaze) | Inspect build evidence and manually approve each signing request. |

One maintainer currently holds all three roles. This is a single-maintainer review. Everyone with repository or signing access must use multi-factor authentication. The maintainer investigates suspected misuse and cooperates with the Foundation on reported violations.

## Release checks

1. Review the changes and dependency sources. Match a protected version tag to the reviewed commit and package version.
2. Build from that revision on GitHub-hosted Windows runners. Require passing tests, model and runtime integrity checks, installer verification and a packaged-browser smoke test.
3. Submit only the installer from that workflow run. Restrict the signing policy to the trusted repository, approved workflow and installer configuration. Check the run, commit, product name, version and SHA-256 before manual approval. Never sign upstream binaries separately.
4. Verify the returned Authenticode signature, timestamp and approved certificate fingerprint. Compute a new SHA-256 from the signed bytes. Release publication remains a separate manual decision.
5. Identify signed files and their publisher on the download page. If a signature or checksum is unexpected, stop distribution and investigate through the [security reporting process](../SECURITY.md).

If the application is accepted, the expected certificate publisher is SignPath Foundation. The following attribution applies only to releases actually signed through the program.

> Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)

## Privacy and installation

Read the [privacy policy](PRIVACY.md) before installing. The Full installer requests machine-wide installation, registers browser capabilities and creates shortcuts. Remove it from **Windows Settings → Apps → Installed apps**. Review local profile data separately before disposing of a shared computer.

[Build and approval procedure](SIGNING-SETUP.md) · [SignPath Foundation conditions](https://signpath.org/terms)
