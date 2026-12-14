# Windows build and signing setup

The [workflow](../.github/workflows/windows-installer.yml) runs only on manual dispatch. It has no release publication permission. It does not run on pull requests, pushes or tag creation. No SignPath account is needed to build an unsigned installer.

## Rehearse before enabling signing

1. In a clean checkout follow the [Windows prerequisites](BUILD-WINDOWS.md). Run `pwsh -NoProfile -File scripts/ci-windows.ps1` to exercise the build locally. Local builds are ineligible for this signing workflow.
2. Once the workflow is on the default branch, choose **Actions → Windows installer → Run workflow** on the reviewed branch. Leave signing unchecked. GitHub-hosted Windows minutes and storage are subject to account limits.
3. Inspect the run log, the single EXE in the unsigned artifact and the verification report and hash in the checks artifact. Both expire after seven days. Confirm the source revision, dependency digests, five language checks and packaged model. A different MSVC version can change the pinned worker digest. Reproduce and review the difference before any lock update. Never bypass that check.

## Activate only after Foundation approval

- Confirm eligibility of the NSIS wrapper, its uninstaller and the bundled branded Electron runtime. Obtain an approved installer-only configuration, product name and version rules, timestamping, a GitHub trusted build integration and a policy requiring manual approval on every request.
- Enforce MFA, protect main and release tags, limit who can create tags and require review of workflow changes. Restrict the **signpath-production** GitHub environment to protected release tags and configure a required reviewer. Verify that untrusted branches cannot use that environment.
- Set environment secret `SIGNPATH_API_TOKEN` to a submitter-only credential. Store no token in source, logs or build artifacts. Configure environment variables `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_POLICY_SLUG`, `SIGNPATH_ARTIFACT_SLUG` and `SIGNPATH_CERT_SHA256`. The last value is the 64-digit SHA-256 fingerprint of the approved leaf certificate, verified with the Foundation. Review certificate changes independently.
- Check privacy disclosures and installer controls against the [Foundation terms](https://signpath.org/terms). Confirm the [Code signing policy](CODE-SIGNING-POLICY.md) is linked from both the project and download pages.
- Set repository variable `SIGNPATH_ENABLED` to `true` only after the above checks. Keep it absent or false during evaluation.

## Request a signature

Dispatch the reviewed workflow on a **new protected tag** matching `v<package version>` and select signing. A historical tag without the workflow cannot run it. Compare the GitHub run, commit, artifact ID and SHA-256 with SignPath before approving. The action waits up to one hour for completion. On timeout, check the original request before retrying to avoid duplicate requests.

Download the signed artifact and check the installer again with `Get-AuthenticodeSignature` and `Get-FileHash -Algorithm SHA256`. Verify the certificate, timestamp, intended version and filename. Test installation and removal in a disposable Windows environment. Publish the signed EXE and its **new** checksum together only after approval. Keep the unsigned and signed artifacts distinct.

To suspend signing, disable the repository variable, cancel pending runs and requests, and revoke compromised credentials. Follow the [SignPath integration guide](https://docs.signpath.io/trusted-build-systems/github).
