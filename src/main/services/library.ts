import { dialogText } from '../platform/dialog-copy';
import { appDialogs } from '../platform/app-dialog';
import { app, dialog } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readBookmarks, writeBookmarks } from './bookmark-files.js';
import { MAX_VISITS, readBackup, type BrowserDataStore } from './data-store.js';
import { edgeBookmarkFile, edgeBookmarkProfiles, edgeBookmarkRoot, MAX_BOOKMARK_FILE_BYTES } from './edge-bookmark-profiles.js';
import type { ServiceContext } from './downloads.js';
import { addressSuggestions } from './address-suggestions.js';

const MiB = 1024 * 1024;
type Ticket = { path: string; fingerprint: string; profile: string; window: number; expires: number };

async function readBoundedFile(file: string, maximum: number) {
  const info = await lstat(file);
  if (!info.isFile() || info.size >= maximum) throw new Error('The selected file exceeds the allowed size or type.');
  const handle = await open(file, 'r');
  try {
    const observed = await handle.stat();
    if (observed.ino !== info.ino || observed.dev !== info.dev || observed.size !== info.size) throw new Error('The selected file changed.');
    const buffer = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) throw new Error('The selected file changed while reading.');
      offset += bytesRead;
    }
    if ((await handle.stat()).mtimeMs !== observed.mtimeMs) throw new Error('The selected file changed while reading.');
    return { buffer, fingerprint: createHash('sha256').update(buffer).digest('hex') };
  } finally { await handle.close(); }
}

export class Library {
  private readonly tickets = new Map<string, Ticket>();

  constructor(private readonly data: BrowserDataStore) {}

  suggestions(owner: ServiceContext, query: string, locale: string, history: boolean, bookmarks: boolean) {
    if (owner.privateMode || !query.trim() || query.length > 256) return [];
    return addressSuggestions(history ? this.data.history(owner.profileId, '', MAX_VISITS) : [],
      bookmarks ? this.data.bookmarks(owner.profileId) : [], query, locale);
  }

  async handle(owner: ServiceContext, action: string, input: Record<string, unknown>, context = () => owner) {
    const profile = owner.profileId;
    const requireBookmarkScope = () => {
      const current = context();
      if (current.window !== owner.window || current.session !== owner.session ||
          current.privateMode || current.profileId !== profile || owner.window.isDestroyed()) {
        throw new Error('The active profile changed. Start the bookmark transfer again.');
      }
    };
    if (action === 'history') {
      const query = typeof input.query === 'string' ? input.query.slice(0, 256) : '';
      const limit = typeof input.limit === 'number' && Number.isInteger(input.limit) ? Math.max(1, Math.min(MAX_VISITS, input.limit)) : 100;
      return owner.privateMode ? [] : this.data.history(profile, query, limit);
    }
    if (action === 'bookmarks') return this.data.bookmarks(profile);
    if (action === 'hasBookmark') return !!this.data.findBookmark(profile, input.url);
    if (action === 'folders') return this.data.folders(profile);
    if (action === 'addBookmark') return this.data.addBookmark(profile, {
      url: input.url, title: input.title ?? '', folder: input.folder, parent: input.parent,
    });
    if (owner.privateMode) throw new Error('Open a regular window to change the library or create a backup.');
    if (action === 'moveBookmark') return this.data.moveBookmark(profile, input.id, input.folder);
    if (action === 'removeBookmark') return this.data.removeBookmark(profile, input.id);
    if (action === 'removeHistory') {
      if (!Array.isArray(input.entries)) throw new Error('Select history entries to remove.');
      return this.data.removeHistory(profile, input.entries);
    }
    if (action === 'clearHistory') {
      const result = await appDialogs.showMessageBox(owner.window, {
        type: 'warning', message: dialogText(owner.window, 'Clear this profile’s browsing history?', 'Bu profilin tarama geçmişi temizlensin mi?', 'Rensa webbhistoriken för den här profilen?'),
        buttons: ['Cancel', 'Clear history'], defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1 && !owner.window.isDestroyed() ? this.data.clearHistory(profile) : 0;
    }
    if (action === 'export' || action === 'exportBookmarks') {
      const html = action === 'exportBookmarks' || input.format === 'html';
      const content = html ? writeBookmarks(this.data.bookmarks(profile), this.data.folders(profile))
        : JSON.stringify(this.data.export(profile), null, 2) + '\n';
      if (Buffer.byteLength(content) >= 12 * MiB) throw new Error('The portable backup exceeds 12 MiB.');
      const result = await dialog.showSaveDialog(owner.window, {
        title: html ? 'Export bookmarks as HTML' : 'Save a portable library backup',
        defaultPath: path.join(app.getPath('documents'), html ? 'sapifortis-bookmarks.html' : 'sapifortis-library.json'),
        filters: [html ? { name: 'Netscape bookmarks', extensions: ['html'] } : { name: 'Sapifortis JSON backup', extensions: ['json'] }],
        properties: ['showOverwriteConfirmation'],
      });
      if (result.canceled || !result.filePath || owner.window.isDestroyed()) return null;
      if (html) requireBookmarkScope();
      const destination = result.filePath;
      const selected = await lstat(destination).catch(() => undefined);
      if (selected && !selected.isFile()) throw new Error('The backup destination is invalid.');
      const stage = path.join(path.dirname(destination), `.sapifortis-backup-${randomUUID()}.tmp`);
      try {
        await writeFile(stage, content, { flag: 'wx', encoding: 'utf8', flush: true, mode: 0o600 });
        const bytes = await readFile(stage);
        if (!bytes.equals(Buffer.from(content))) throw new Error('Backup readback failed.');
        if (html) readBookmarks(bytes);
        else readBackup(bytes);
        if (selected) {
          const current = await lstat(destination);
          if (current.ino !== selected.ino || current.dev !== selected.dev || current.mtimeMs !== selected.mtimeMs) {
            throw new Error('The destination was replaced while saving.');
          }
          if (html) requireBookmarkScope();
          await rename(stage, destination);
        } else {
          if (html) requireBookmarkScope();
          await link(stage, destination);
        }
        return { name: path.basename(destination), bytes: bytes.length };
      } finally { await unlink(stage).catch(() => undefined); }
    }
    if (action === 'previewRestore' || (action === 'restore' && typeof input.token !== 'string')) {
      const result = await dialog.showOpenDialog(owner.window, {
        title: 'Preview a portable profile library', properties: ['openFile'],
        filters: [{ name: 'Sapifortis JSON backup', extensions: ['json'] }],
      });
      const file = result.filePaths[0];
      if (result.canceled || !file || owner.window.isDestroyed()) return null;
      const { buffer, fingerprint } = await readBoundedFile(file, 12 * MiB);
      const backup = readBackup(buffer);
      this.pruneTickets();
      const token = randomUUID();
      this.tickets.set(token, { path: file, fingerprint, profile, window: owner.window.id, expires: Date.now() + 120_000 });
      return { token, sourceProfile: backup.profileId, createdAt: backup.createdAt, name: path.basename(file),
        bookmarks: backup.data.bookmarks.length, history: backup.data.history.length, folders: backup.data.folders.length };
    }
    if (action === 'restore') {
      const token = String(input.token);
      const saved = this.tickets.get(token);
      if (!saved || saved.window !== owner.window.id || saved.profile !== profile || saved.expires <= Date.now()) {
        throw new Error('Preview the backup again before restoring it.');
      }
      this.tickets.delete(token);
      const approval = await appDialogs.showMessageBox(owner.window, {
        type: 'warning', message: dialogText(owner.window, 'Restore this profile’s library?', 'Bu profilin kitaplığı geri yüklensin mi?', 'Återställ biblioteket för den här profilen?'),
        detail: dialogText(owner.window, 'Bookmarks and history in this profile will be replaced. The current library will remain available for rollback.', 'Bu profildeki yer imleri ve geçmiş değiştirilecek. İsterseniz mevcut kitaplığa geri dönebilirsiniz.', 'Profilens bokmärken och historik ersätts. Du kan återgå till det nuvarande biblioteket.'),
        buttons: ['Cancel', 'Restore library'], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (approval.response !== 1 || owner.window.isDestroyed()) return null;
      const readback = await readBoundedFile(saved.path, 12 * MiB);
      if (readback.fingerprint !== saved.fingerprint) throw new Error('The selected backup changed after preview.');
      const backup = readBackup(readback.buffer);
      this.data.restore(profile, backup);
      return { restored: true, bookmarks: backup.data.bookmarks.length, history: backup.data.history.length };
    }
    if (action === 'rollback') {
      const result = await appDialogs.showMessageBox(owner.window, {
        type: 'warning', message: dialogText(owner.window, 'Roll back the last library restore?', 'Kitaplığın son geri yükleme işlemi geri alınsın mı?', 'Ångra den senaste återställningen av biblioteket?'),
        buttons: ['Cancel', 'Roll back'], defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1 && !owner.window.isDestroyed() && this.data.rollback(profile);
    }
    if (action === 'edgeBookmarkProfiles') return edgeBookmarkProfiles(edgeBookmarkRoot());
    if (action === 'import' || action === 'importBookmarks' || action === 'importEdgeBookmarks') {
      const edge = action === 'importEdgeBookmarks';
      const root = edge ? edgeBookmarkRoot() : undefined;
      let file: string;
      let sourceFolder: string | undefined;
      if (edge) {
        const selected = await edgeBookmarkFile(root, input.id);
        if (!selected) throw new Error('The selected Microsoft Edge profile has no readable bookmarks.');
        file = selected.file;
        sourceFolder = `Microsoft Edge (${selected.name})`;
      } else {
        const selected = await dialog.showOpenDialog(owner.window, {
          title: 'Select an exported bookmark file', properties: ['openFile'],
          filters: [{ name: 'Bookmarks HTML or JSON', extensions: ['html', 'htm', 'json'] }, { name: 'Bookmarks files', extensions: ['*'] }],
        });
        if (selected.canceled || !selected.filePaths[0] || owner.window.isDestroyed()) return null;
        file = selected.filePaths[0];
      }
      requireBookmarkScope();
      const selected = await readBoundedFile(file, MAX_BOOKMARK_FILE_BYTES);
      const bookmarks = readBookmarks(selected.buffer, sourceFolder);
      if (owner.window.isDestroyed()) return null;
      const confirmed = await appDialogs.showMessageBox(owner.window, {
        type: 'question', message: dialogText(owner.window, `Import ${bookmarks.bookmarks.length} bookmarks and ${bookmarks.folders.length} folders?`, `${bookmarks.bookmarks.length} yer imi ve ${bookmarks.folders.length} klasör içe aktarılsın mı?`, `Importera ${bookmarks.bookmarks.length} bokmärken och ${bookmarks.folders.length} mappar?`),
        detail: sourceFolder ?? path.basename(file), buttons: ['Cancel', 'Import bookmarks'], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (confirmed.response !== 1 || owner.window.isDestroyed()) return null;
      if (edge && (await edgeBookmarkFile(root, input.id))?.file !== file) throw new Error('The bookmark file changed after preview.');
      const { fingerprint } = await readBoundedFile(file, MAX_BOOKMARK_FILE_BYTES);
      if (fingerprint !== selected.fingerprint) throw new Error('The bookmark file changed after preview.');
      if (owner.window.isDestroyed()) return null;
      requireBookmarkScope();
      const result = this.data.importBookmarks(profile, bookmarks);
      return { ...result, skipped: result.skipped + bookmarks.skipped };
    }
    throw new Error('Unsupported library action.');
  }

  private pruneTickets() {
    for (const [token, ticket] of this.tickets) if (ticket.expires <= Date.now()) this.tickets.delete(token);
    if (this.tickets.size >= 30) this.tickets.delete(this.tickets.keys().next().value!);
  }
}
