import { menuLabel } from '../platform/page-menu-copy';
import { dialogLocale, dialogText } from '../platform/dialog-copy';
import { appDialogs } from '../platform/app-dialog';
import { app, dialog, safeStorage, shell, type BaseWindow, type DownloadItem, type Session, type WebContents } from 'electron';
import { riskName } from '../platform/security-policy';
import { inspectDownload } from './download-inspection';
import { randomUUID } from 'node:crypto';
import { lstat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BrowserDataStore } from './data-store.js';
import { Sade, suggestedFilename, type DownloadSummary } from './sade.js';
import { httpUrl, managedUrl } from './transport.js';

export type ServiceContext = {
  profileId: string;
  privateMode: boolean;
  window: BaseWindow;
  session: Session;
  activeContents?: WebContents;
};

type BrowserDownload = {
  summary: DownloadSummary;
  scope: string;
  item?: DownloadItem;
  completedPath?: string;
  restartUrl?: string;
  canResume?: boolean;
  time: number;
  bytes: number;
};
type Pending = {
  url: string;
  owner: ServiceContext;
  row: BrowserDownload;
  contentsId?: number;
};
type Archive = { summary: DownloadSummary; file: string };

function downloadScope(owner: ServiceContext) {
  return owner.privateMode ? `private-window-${owner.window.id}` : owner.profileId;
}

function terminal(state: DownloadSummary['state']) {
  return state === 'completed' || state === 'cancelled' || state === 'failed';
}

export class DownloadService {
  private readonly registrations = new WeakMap<Session, { contexts: Map<number, ServiceContext>; pending: Pending[] }>();
  private readonly chromium = new Map<string, BrowserDownload>();
  private readonly sade: Sade;
  private readonly recoveryAvailable: Promise<boolean>;

  constructor(dataRoot: string, private readonly notify: (profile: string, event: string, value: unknown) => void,
    private readonly data?: BrowserDataStore) {
    const windowsStorage = process.platform === 'win32';
    this.recoveryAvailable = windowsStorage ? safeStorage.isAsyncEncryptionAvailable().catch(() => false) : Promise.resolve(false);
    this.sade = new Sade({
      journal: path.join(dataRoot, 'DownloadCheckpoints'),
      encrypt: windowsStorage ? async (value) => await this.recoveryAvailable ? safeStorage.encryptStringAsync(value) : undefined : undefined,
      decrypt: windowsStorage ? async (value) => (await safeStorage.decryptStringAsync(value)).result : undefined,
      notify: (profile, summary) => {
        if (summary.state === 'completed') this.archive(profile, summary, this.sade.file(profile, summary.id));
        notify(profile, 'downloads.state', summary);
      },
      markOrigin: process.platform === 'win32' ? async (file, origin) => {
        await writeFile(`${file}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${origin.href}\r\n`, {
          encoding: 'utf8', flag: 'w', flush: true,
        });
      } : undefined,
    });
  }

  configure(session: Session, owner: ServiceContext) {
    let registration = this.registrations.get(session);
    if (!registration) {
      const owned = { contexts: new Map<number, ServiceContext>(), pending: [] as Pending[] };
      registration = owned;
      this.registrations.set(session, owned);
      session.on('will-download', (event, item, contents) => {
        const index = owned.pending.findIndex((request) =>
          (request.contentsId === undefined || request.contentsId === contents?.id) &&
          (request.url === item.getURL() || item.getURLChain().includes(request.url)));
        const request = index >= 0 ? owned.pending.splice(index, 1)[0] : undefined;
        const candidates = [...owned.contexts.values()];
        const context = request?.owner ?? candidates.find((candidate) => candidate.activeContents?.id === contents?.id) ??
          candidates.find((candidate) => candidate.window.isFocused()) ?? candidates[0];
        if (!context || context.window.isDestroyed() ||
            contents?.getURL().startsWith('sapifortis:') && !request) {
          event.preventDefault();
          return;
        }
        this.observeChromium(item, context, request?.row);
      });
    }
    if (!registration.contexts.has(owner.window.id)) {
      const owned = registration;
      const id = owner.window.id;
      owner.window.once('closed', () => {
        owned.contexts.delete(id);
        if (owner.privateMode) {
          for (const [id, row] of this.chromium) {
            if (row.scope !== downloadScope(owner)) continue;
            row.item?.cancel();
            this.chromium.delete(id);
          }
        }
      });
    }
    registration.contexts.set(owner.window.id, owner);
  }

  async handle(owner: ServiceContext, action: string, input: Record<string, unknown>) {
    const scope = downloadScope(owner);
    if (action === 'list') {
      await this.sade.ready;
      const owned = [...this.chromium.values()].filter((row) => row.scope === scope).map((row) => ({
        ...row.summary, canRestart: terminal(row.summary.state) && !!row.restartUrl, canResume: row.canResume,
      }));
      const current = [...owned, ...(owner.privateMode ? [] : this.sade.list(owner.profileId)
        .map(summary => ({ ...summary, canRestart: terminal(summary.state) })))].reverse();
      if (owner.privateMode) return current;
      const seen = new Set(current.map(({ id }) => id));
      return [...current, ...this.readArchive(owner.profileId).filter(({ summary }) => !seen.has(summary.id))
        .map(({ summary }) => summary)];
    }
    if (action === 'folder') {
      const error = await shell.openPath(app.getPath('downloads'));
      if (error) throw new Error(error);
      return;
    }
    if (action === 'add') return this.add(owner, input);
    if (typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/u.test(input.id)) throw new Error('Invalid download identity.');
    const row = this.chromium.get(input.id);
    if (row && row.scope !== scope) return null;
    if (action === 'restart') {
      if (row && terminal(row.summary.state) && row.restartUrl) {
        return this.startChromium(owner, httpUrl(row.restartUrl), 'Browser session download.', row.summary.route === 'Legacy Chromium');
      }
      const options = !owner.privateMode && this.sade.restartOptions(scope, input.id);
      return options ? this.add(owner, options) : null;
    }
    if (action === 'remove' || action === 'trash') {
      const id = input.id;
      const archived = owner.privateMode ? undefined : this.readArchive(scope).find(entry => entry.summary.id === id);
      const summary = row?.summary ?? (!owner.privateMode ? this.sade.list(scope).find(entry => entry.id === id) : undefined) ?? archived?.summary;
      if (!summary || !terminal(summary.state)) return null;
      if (action === 'trash') {
        const file = row?.completedPath ?? (!owner.privateMode ? this.sade.file(scope, id) : undefined) ?? archived?.file;
        if (!file || summary.state !== 'completed' || owner.window.isDestroyed()) return null;
        const before = await lstat(file);
        if (!before.isFile() || before.size !== summary.receivedBytes) throw new Error('Download file has changed.');
        const tr = input.locale === 'tr', sv = input.locale === 'sv';
        const message = tr ? 'Dosya Geri Dönüşüm Kutusu’na taşınsın mı?' : sv ? 'Flytta filen till papperskorgen?' : 'Move this file to the Recycle Bin?';
        const { response } = await appDialogs.showMessageBox(owner.window, {
          type: 'warning', message, detail: file.replace(/[‪-‮⁦-⁩]/gu, ''),
          buttons: tr ? ['İptal', 'Taşı'] : sv ? ['Avbryt', 'Flytta'] : ['Cancel', 'Move'],
          defaultId: 0, cancelId: 0, noLink: true,
        });
        if (response !== 1 || owner.window.isDestroyed()) return null;
        const after = await lstat(file);
        if (!after.isFile() || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs || before.size !== after.size)
          throw new Error('Download file has changed.');
        await shell.trashItem(file);
      }
      if (archived) this.data?.saveSetting(scope, 'downloads.completed', this.readArchive(scope).filter(entry => entry.summary.id !== id));
      if (row) this.chromium.delete(id);
      else if (!owner.privateMode) this.sade.forget(scope, id);
      return;
    }
    if (action === 'reveal' || action === 'open' || action === 'inspect') {
      const archived = owner.privateMode ? undefined : this.readArchive(owner.profileId).find(({ summary }) => summary.id === input.id);
      const file = row?.completedPath ?? (owner.privateMode ? undefined : this.sade.file(owner.profileId, input.id)) ?? archived?.file;
      if (file && !owner.window.isDestroyed()) {
        if (action === 'inspect') return inspectDownload(file);
        if (action === 'reveal') shell.showItemInFolder(file);
        else {
          const risk = riskName(path.basename(file));
          const filename = path.basename(file).replace(/[\u202a-\u202e\u2066-\u2069]/gu,'');
          const ext = path.extname(file);
          const result = await appDialogs.showMessageBox(owner.window, {
            type: 'warning', message: dialogText(owner.window, `Open ${filename}?`, `${filename} açılsın mı?`, `Öppna ${filename}?`),
            detail: (risk.misleading ? dialogText(owner.window,'Misleading filename. ','Yanıltıcı dosya adı. ','Vilseledande filnamn. ') : '') +
              (risk.executable ? dialogText(owner.window,'This file can run code. ','Bu dosya kod çalıştırabilir. ','Filen kan köra kod. ') : '') +
              dialogText(owner.window,`Extension: ${ext}. Open files only when you trust their source.`,
                `Uzantı: ${ext}. Yalnızca kaynağına güvendiğiniz dosyaları açın.`,
                `Filändelse: ${ext}. Öppna bara filer från källor du litar på.`),
            buttons: ['Cancel', 'Open file'], defaultId: 0, cancelId: 0, noLink: true,
          });
          if (result.response === 1 && !owner.window.isDestroyed()) {
            const error = await shell.openPath(file);
            if (error) throw new Error(error);
          }
        }
      }
      return row ? { ...row.summary } : this.sade.list(scope).find(({ id }) => id === input.id) ?? archived?.summary ?? null;
    }
    if (action !== 'pause' && action !== 'resume' && action !== 'cancel') throw new Error('Unsupported download action.');
    if (row) {
      if (!row.item || terminal(row.summary.state)) return { ...row.summary };
      if (action === 'pause') row.item.pause();
      else if (action === 'resume' && (row.item.isPaused() || row.item.canResume())) row.item.resume();
      else if (action === 'cancel') row.item.cancel();
      return { ...row.summary };
    }
    if (owner.privateMode) return null;
    return this.sade.control(owner.profileId, input.id, action);
  }

  private async add(owner: ServiceContext, input: Record<string, unknown>) {
    const url = httpUrl(input.url);
    this.configure(owner.session, owner);
    const route = input.route ?? 'sade';
    if (route !== 'sade' && route !== 'recovery' && route !== 'legacy') throw new Error('Invalid requested download route.');
    const speedKiB = input.speedKiB ?? 0;
    if (typeof speedKiB !== 'number' || !Number.isInteger(speedKiB) ||
        (speedKiB !== 0 && (speedKiB < 64 || speedKiB > 102400))) {
      throw new Error('Set the speed cap between 64 and 102400 KiB/s, or leave it off.');
    }
    if (route === 'legacy') {
      return this.startChromium(owner, url,
        speedKiB ? 'This Chromium route does not support a speed cap.' : 'Legacy route selected.', true);
    }
    if (owner.privateMode) {
      if (route === 'recovery') throw new Error('Restart recovery requires a regular browser window.');
      return this.startChromium(owner, url, 'Private downloads use the current Chromium session.');
    }
    if (route === 'recovery' && !await this.recoveryAvailable) {
      throw new Error('Windows secure storage is unavailable for restart recovery.');
    }
    try {
      managedUrl(url.href);
    } catch (error) {
      if (route === 'recovery') throw error;
      return this.startChromium(owner, url, 'This address requires the Chromium session.');
    }
    const result = await dialog.showSaveDialog(owner.window, {
      title: route === 'recovery' ? 'Save with restart recovery' : menuLabel(dialogLocale(owner.window) ?? 'en-US', 'Save download'),
      defaultPath: path.join(app.getPath('downloads'), suggestedFilename(url)),
      properties: ['showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath || owner.window.isDestroyed()) return null;
    return this.sade.add({
      profileId: owner.profileId, url: url.href, destination: result.filePath, recovery: route === 'recovery',
      speedKiB, autoResume: input.autoResume === true && await this.recoveryAvailable,
      fallback: route === 'sade' ? (reason) => {
        if (!owner.window.isDestroyed()) this.startChromium(owner, url, reason);
      } : undefined,
    });
  }

  private startChromium(owner: ServiceContext, url: URL, reason: string, legacy = false) {
    const row = this.newBrowserDownload(owner, {
      name: suggestedFilename(url), url: owner.privateMode ? undefined : url.origin + url.pathname,
      route: legacy ? 'Legacy Chromium' : 'Chromium', reason,
    });
    row.restartUrl = url.href;
    const registration = this.registrations.get(owner.session)!;
    const contents = owner.activeContents;
    const canUseContents = contents && !contents.isDestroyed() && contents.session === owner.session &&
      !contents.getURL().startsWith('sapifortis:');
    const request: Pending = { owner, url: url.href, row, contentsId: canUseContents ? contents.id : undefined };
    registration.pending.push(request);
    const timeout = setTimeout(() => {
      const index = registration.pending.indexOf(request);
      if (index >= 0) {
        registration.pending.splice(index, 1);
        row.summary.state = 'failed';
        row.summary.reason = 'Chromium did not create a download for this address.';
        this.emit(owner, row);
      }
    }, 20_000);
    timeout.unref();
    if (canUseContents) contents.downloadURL(url.href);
    else owner.session.downloadURL(url.href);
    this.emit(owner, row);
    return { ...row.summary };
  }

  private newBrowserDownload(owner: ServiceContext, data: Pick<DownloadSummary, 'name' | 'url' | 'route' | 'reason'>) {
    const row: BrowserDownload = {
      scope: downloadScope(owner), time: performance.now(), bytes: 0,
      summary: {
        id: randomUUID(), ...data, state: 'queued', totalBytes: 0, receivedBytes: 0, committedBytes: 0,
        speedBps: 0, sessionOnly: owner.privateMode,
      },
    };
    if (this.chromium.size >= 512) {
      for (const [id, old] of this.chromium) {
        if (terminal(old.summary.state)) {
          this.chromium.delete(id);
          break;
        }
      }
    }
    this.chromium.set(row.summary.id, row);
    return row;
  }

  private observeChromium(item: DownloadItem, owner: ServiceContext, planned?: BrowserDownload) {
    const row = planned ?? this.newBrowserDownload(owner, { name: item.getFilename(), url: undefined, route: 'Chromium',
      reason: 'Browser session download.' });
    row.summary.name = item.getFilename();
    if (!owner.privateMode) {
      try { row.summary.url = new URL(item.getURL()).origin; } catch { /* No web origin. */ }
    }
    // Keep the original address in memory only. The archived origin cannot replay a download.
    if (!planned) {
      try { row.restartUrl = httpUrl(item.getURLChain()[0] ?? item.getURL()).href; } catch { /* Blob or local download. */ }
    }
    row.item = item;
    item.setSaveDialogOptions({ title: menuLabel(dialogLocale(owner.window) ?? 'en-US', 'Save download'), properties: ['showOverwriteConfirmation'] });
    item.on('updated', (_event, state) => {
      if (owner.window.isDestroyed() && owner.privateMode) return;
      const bytes = item.getReceivedBytes();
      const time = performance.now();
      if (time - row.time >= 800) {
        row.summary.speedBps = Math.max(0, Math.round((bytes - row.bytes) * 1000 / (time - row.time)));
        row.time = time;
        row.bytes = bytes;
      }
      row.summary.totalBytes = item.getTotalBytes();
      row.summary.receivedBytes = bytes;
      row.summary.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'downloading';
      row.canResume = item.isPaused() || item.canResume();
      if (row.summary.state !== 'downloading') row.summary.speedBps = 0;
      row.summary.etaSeconds = row.summary.speedBps && row.summary.totalBytes > bytes
        ? Math.ceil((row.summary.totalBytes - bytes) / row.summary.speedBps) : undefined;
      this.emit(owner, row);
    });
    item.once('done', (_event, state) => {
      if (owner.window.isDestroyed() && owner.privateMode) return;
      row.summary.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'failed';
      row.summary.receivedBytes = item.getReceivedBytes();
      row.summary.committedBytes = state === 'completed' ? row.summary.receivedBytes : 0;
      row.summary.speedBps = 0;
      row.summary.etaSeconds = undefined;
      row.completedPath = state === 'completed' ? item.getSavePath() : undefined;
      row.item = undefined;
      if (!owner.privateMode && state === 'completed') this.archive(owner.profileId, row.summary, row.completedPath);
      this.emit(owner, row);
    });
    this.emit(owner, row);
  }

  private emit(owner: ServiceContext, row: BrowserDownload) {
    if (!owner.privateMode) this.notify(owner.profileId, 'downloads.state', { ...row.summary });
  }

  private readArchive(profile: string) {
    return this.data?.setting<Archive[]>(profile, 'downloads.completed') ?? [];
  }

  private archive(profile: string, summary: DownloadSummary, file: string | undefined) {
    if (!file || !this.data || !path.isAbsolute(file)) return;
    try {
      const stored = this.readArchive(profile).filter((row) => row.summary.id !== summary.id);
      this.data.saveSetting(profile, 'downloads.completed', [{ summary: { ...summary, url: undefined }, file }, ...stored].slice(0, 96));
    } catch { /* The on-disk download remains complete if the optional archive cannot be updated. */ }
  }

  dispose() { this.sade.dispose(); }
}
