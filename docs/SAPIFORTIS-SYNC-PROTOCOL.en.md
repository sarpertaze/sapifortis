# Sapifortis 1.2.3 Windows profile archives

Install 64-bit 7-Zip in its standard Windows location. Open the profile menu and choose **Create profile file**. Enter an 8–38 character password twice. Punctuation is allowed. Emoji are excluded. Keep your password safe.

- **Update profile** saves the latest data to the same local `Sapifortis-Profil.7z` file. **Delete local file** asks for confirmation and keeps both the browser data and the Drive copy.
- **Upload to Drive** copies the last saved archive to `Sapifortis Yedekleri` in Google Drive for desktop. Check the desktop client for upload progress.
- **Web ↗** opens Google Drive in a new tab and selects the archive in File Explorer. Drag it into the intended Drive folder yourself. This option works without the desktop client.
- **Restore from Drive** reads the desktop folder and asks for confirmation before replacing data. For a manual web upload, keep the same folder and filename to use this option later.

Transfers are manual. Page, site, tab and interface zoom stay on the current device. Passwords and form data are separate opt-in categories and require Windows verification.

## Archive format

The encrypted 7-Zip container holds one entry named `Sapifortis.sfp`. It contains the SFP1 marker, a 24-byte salt and an authenticated encrypted payload. The payload identifies its format as `Sapifortis/1`. The implementation reads only the expected entry and validates it before applying data. See [profile-7z.ts](../src/main/services/profile-7z.ts).

The default categories are bookmarks, history, settings, tabs, notes and the extension inventory. Restoring an inventory does not install extensions. Passwords and form information are optional. The archive filter excludes zoom on both export and import, including older compatible SFP1 archives. Earlier two-file backups are left on disk. This panel does not import them.

## File handling

The browser manages a local file per profile. Drive for desktop uses `Sapifortis Yedekleri/Sapifortis-Profil.7z` in the selected folder. Keep distinct profiles in separate destinations. The browser checks for changes before overwriting a file and verifies the bytes after writing. Windows virtual Drive mounts can report zero hard links for a file and its parent. The exception applies only to the Drive path. The local backup still requires one link.

Only user actions initiate a transfer. Web upload opens a fixed Google Drive URL and reveals the verified file locally. No file path, archive or password is sent in that URL. The user completes the upload on the website. Desktop file verification establishes that the mounted copy is readable. Confirm cloud completion with the provider before changing computers.
