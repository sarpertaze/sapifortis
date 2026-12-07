# Sapifortis local data and productivity

## App data

On Windows, Sapifortis uses `%LOCALAPPDATA%\Sapifortis\vault.sqlite` for app data. SQLite stores one versioned, typed snapshot for settings, active workspace, saved tabs, history, bookmarks and folders, download records, permission decisions, site exceptions, extension metadata, custom themes, widgets, shortcuts and notes. The app validates each section before committing a write. SQLite uses WAL mode and transactions for consistent commits. Schema versions above the app’s supported version fail to open. Chromium manages its own profile data under the `Chromium` directory. [Node SQLite reference](https://nodejs.org/docs/latest-v24.x/api/sqlite.html), [Electron app paths](https://www.electronjs.org/docs/latest/api/app#appsetpathname-path).

Regular records belong to a browsing profile. Private browsing actions use separate in-memory sessions. Private downloads also have an in-memory list that disappears at private window close. Files saved through a download dialog remain at the chosen location. Clearing a profile’s browsing history removes its records from both the active app snapshot and the app’s retained restore snapshot. A portable export already on disk has its own lifetime.

## Import and export

In **Settings → Import & Export**, choose the data and the source. The app uses a selected local file or browser profile and shows the intended workspace, the number of eligible and new records, any duplicates, and the entries it will skip. Confirming an import merges the validated records in the target browsing profile. Cancellation, a changed source or an obsolete destination leaves existing data intact.

| Data | Import | Export |
| --- | --- | --- |
| Bookmarks | Netscape bookmarks HTML, or the version 1 local `Bookmarks` file of a supported Chrome, Edge or Brave profile | Netscape bookmarks HTML |
| Browsing history | Sapifortis history JSON or the checkpointed version 70 `History` database of a supported Chrome, Edge or Brave profile | Sapifortis history JSON, scoped to the current profile |
| Passwords | A browser's user-exported UTF-8 password CSV or a protected Sapifortis archive | Windows-protected `.safepass` archive |

History and password transfers require Windows identity verification. Windows displays its own Hello dialog when available. Otherwise Sapifortis offers to lock the computer with your explicit confirmation. Sign back into the same Windows session within two minutes using its normal sign-in method. The app receives a verification result and uses it for the current transfer. This also applies to local backup actions that contain history. [Windows identity verification](https://learn.microsoft.com/en-us/windows/win32/api/userconsentverifierinterop/nf-userconsentverifierinterop-iuserconsentverifierinterop-requestverificationforwindowasync) · [Windows workstation lock](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-lockworkstation)

History records retain supported titles and visit times. The transfer strips URL queries and fragments and skips unsupported URL schemes. Use a closed source browser for direct history migration. Sapifortis reads the selected database through a read-only SQLite connection and refuses an active journal or a database that changes during verification. [SQLite read-only URI](https://www.sqlite.org/uri.html)

The password importer accepts the URL, username and password columns of an explicitly selected CSV. Keep the source file private. The application writes only Windows-encrypted password data to its separate `credentials.sqlite` file and password archives. Decryption requires the original Windows account and the available Sapifortis encryption key. Password archives are for Sapifortis. Website autofill and third-party password export are outside this build. Active sessions, authentication cookies, passkeys and payment data stay in their original stores. [Chrome password file format](https://support.google.com/chrome/answer/13068232) · [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)

Bookmark merging matches URLs within the destination folder. The nested model preserves distinct sibling folders with the same title and supports empty folders. Older flat folders remain readable. The Edge Workspaces root stays separate from ordinary bookmarks. Bookmark files are capped at 8 MiB, with 24 nesting levels, 5,000 stored links and 1,000 folders across profiles. History scans consider up to 5,000 visits from a database of at most 64 MiB. Password transfers support at most 2,000 logins per profile and files up to 4 MiB. Export uses a named destination, confirmation when replacing an existing file, an atomic same-directory write and byte-level readback. [Bookmark tree and limits](../src/main/bookmark-tree.ts) · [History transfer](../src/main/history-transfer.ts) · [Password transfer](../src/main/password-transfer.ts)

## Portable backup

Choose the sections in Settings. The allowed sections are settings, bookmarks and folders, history, workspaces and saved tab layout, themes, home widget layout and shortcuts, and extension identity metadata. The export is an **unencrypted JSON file** with a versioned manifest, creation time, selected section list and SHA-256 checksum. The checksum catches corruption. Treat the file as readable text containing browsing information. Sapifortis strips the query and fragment from exported web addresses. Some links may open a different view when restored. Paths and titles can still reveal information about websites you visited.

Notes, downloaded files and their destinations, Chromium profiles and sign-ins, site permission decisions, privacy exceptions, and private activity are excluded. Extension entries contain identity and declared access metadata only. The restore leaves installed extensions in place and adds previously unregistered entries as disabled placeholders. Select and review the unpacked extension before installing it again. No extension code or install path travels through the backup.

The 12 MiB limit, format and section checks, bounded JSON validation, checksum, and safe data types are checked before Sapifortis asks to restore. The import reads one selected regular file and extracts no archive members. An export writes and syncs a temporary file beside the chosen destination before renaming it into place. On confirmed restore, one SQLite transaction saves the typed result and a local snapshot of the previous app data. If either write fails, SQLite rolls back both. The prior snapshot is kept inside the vault for recovery and is replaced on the next successful restore. [SQLite transactions](https://www.sqlite.org/lang_transaction.html).

## Download Center, PDF Studio, and Reader Mode

- Download Center monitors Electron download events. It opens a native Save As dialog with the suggested filename, reports actual byte counts and available controls, and reveals a completed file only when asked. Speed comes from Chromium. An ETA appears only when there is a known size and measured progress. Resume depends on the current item and its server’s support. After a restart, active records return as interrupted history. Downloads require a user gesture, and an interrupted request can leave a partial file. [Electron DownloadItem reference](https://www.electronjs.org/docs/latest/api/download-item).
- PDF Studio reads a regular `.pdf` file selected in the open dialog, up to 32 MiB. Sapifortis checks the header before transferring the bytes to its local PDF.js viewer. To view a Web PDF in PDF Studio, save it first and open the saved document. [PDF.js documentation](https://mozilla.github.io/pdf.js/).
- Reader Mode extracts from the selected HTTP or HTTPS tab on demand. It copies bounded visible article markup within an isolated JavaScript world, applies Mozilla Readability, and returns plain text with the source, title and optional byline. Reader Mode is unavailable when a known site access restriction, visible modal dialog, page change or extraction failure prevents reading. [Electron isolated world API](https://www.electronjs.org/docs/latest/api/web-contents#contentsexecutejavascriptinisolatedworldworldid-scripts-usergesture), [Mozilla Readability](https://github.com/mozilla/readability).

## Verification

Run the Node fixtures and the Electron service smoke in the project directory.

```powershell
node --import tsx --test tests/vault.test.ts tests/productivity.test.ts
node tests/productivity/run-electron-smoke.mjs
```

The fixtures check SQLite persistence, isolated history clearing, backup corruption detection, rollback, and portable exclusions. They also check Reader Mode’s plain-text extraction and source binding, and the local PDF file guard. The Electron smoke opens a loopback article, exercises the actual isolated-world extraction, regular/private DownloadItem completion, progress, pause, resume and cancel, and checks the SQLite readback. It uses test-selected download paths so it can run unattended. Native dialog interaction and renderer PDF controls are outside the service smoke’s scope.
