import { app, dialog, shell, type BaseWindow, type DownloadItem, type Session, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { defaultSettings, isDownloadLimit, type Action, type DownloadRecord, type Settings } from '../shared/contracts';
import { DownloadRateBudget } from './download-rate';
import { riskyExtension, verifiedDownloadPublisher } from './download-signature';
import { enableSadeDownload, readSadeDownloadState } from './sade-download';
import { DownloadRecovery, RecoveryRejected, recoveryUrl } from './download-recovery';

interface DownloadOwner {
  profile: string;
  private: boolean;
  window: BaseWindow;
  language?: Settings['language'];
  warnings?: boolean;
  engine?: Settings['downloadEngine'];
  limitKiB?: number;
}

interface RatePacing {
  limitKiB: number;
  budget?: DownloadRateBudget;
  restart: boolean;
  held: boolean;
  manual: boolean;
  updating: boolean;
  timer?: NodeJS.Timeout;
}

interface ActiveDownload {
  item: DownloadItem;
  contentsId: number;
  owner: DownloadOwner;
  lastEmission: number;
  origin: string | null;
  sadeEnabled?: boolean;
  pacing?: RatePacing;
}

type Operation = Extract<Action, { type: 'download' }>['operation'];
type Listener = (event: Electron.Event, item: DownloadItem, contents: WebContents) => void;
const historyLimit = 300;
const saveTitles = { en: 'Save download', tr: 'İndirilen dosyayı kaydet', sv: 'Spara hämtad fil' } as const;
const riskTitles = { en: 'Save executable download', tr: 'Çalıştırılabilir dosyayı kaydet', sv: 'Spara körbar hämtning' } as const;
interface RecoveryRun { controller: AbortController; stopping?: 'paused' | 'cancelled' }

export function safeDownloadName(input: string): string {
  const segment = input.slice(-640).split(/[\\/]/u).at(-1) ?? '';
  let name = segment.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/gu, '');
  if (/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])$/iu.test(name.split('.')[0].trimEnd())) {
    name = `_${name}`;
  }
  if (name.length > 160) {
    const extension = name.match(/\.[a-z0-9]{1,15}$/iu)?.[0] ?? '';
    name = name.slice(0, 160 - extension.length).replace(/[\ud800-\udbff]$/u, '') + extension;
  }
  return name || 'download';
}

function safeCount(value: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export class DownloadCenter {
  private readonly sessions = new Map<Session, Listener>();
  private readonly active = new Map<string, ActiveDownload>();
  private readonly regular = new Map<string, DownloadRecord>();
  private readonly privateRecords = new Map<string, DownloadRecord>();
  private readonly recoveryRuns = new Map<string, RecoveryRun>();
  private readonly openingRecovery = new Set<BaseWindow>();
  private closed = false;

  constructor(private readonly onChange: (records: DownloadRecord[], persist: boolean) => void, initial: DownloadRecord[],
    private readonly recovery?: DownloadRecovery, private readonly openProfile?: () => string | undefined) {
    const activeAtRestart = new Set(initial.filter(record => record.route === 'chromium-recovery' && record.status === 'progressing')
      .map(record => record.id));
    for (const record of [...initial].sort((a, b) => b.startedAt - a.startedAt).slice(0, historyLimit)) {
      const lostActiveTransfer = record.status === 'progressing' || record.status === 'paused' ||
        (record.status === 'interrupted' && record.canResume);
      this.regular.set(record.id, {
        ...record,
        ...(lostActiveTransfer ? { status: 'interrupted', interruption: 'browser-restarted' } : {}),
        speed: null, eta: null, canResume: false, sade: undefined,
      });
    }
    if (this.recovery?.available) queueMicrotask(() => void this.restoreRecoveries(activeAtRestart));
  }

  private async restoreRecoveries(activeAtRestart: ReadonlySet<string>): Promise<void> {
    let restored = false;
    for (const record of this.regular.values()) {
      if (record.route !== 'chromium-recovery' || record.status !== 'interrupted') continue;
      const checkpoint = await this.recovery?.inspect(record);
      if (checkpoint?.received && this.regular.get(record.id) === record) {
        const restoredRecord = { ...record, received: checkpoint.received, total: checkpoint.total, canResume: true };
        this.regular.set(record.id, restoredRecord);
        restored = true;
        const sameProfile = () => !this.closed && this.openProfile?.() === record.profile;
        if (checkpoint.automatic && activeAtRestart.has(record.id) && sameProfile() && this.recoveryRuns.size < 4) {
          this.runRecovery(restoredRecord, { mayConnect: sameProfile });
        }
      }
    }
    if (restored && !this.closed) this.emit(false);
  }

  canSaveRecoverably(link: string | null): URL | undefined {
    return link && this.recovery?.available ? recoveryUrl(link) : undefined;
  }

  get restartRecoveryAvailable(): boolean { return Boolean(this.recovery?.available); }

  async saveRecoverably(url: URL, profile: string, window: BaseWindow, settings: Settings,
    current: () => boolean, title: string, automatic = false): Promise<boolean> {
    if (!this.recovery?.available || this.openingRecovery.has(window) || this.recoveryRuns.size >= 4 ||
        !recoveryUrl(url.href) || settings.downloadEngine !== 'legacy' || !current()) return false;
    const proposed = safeDownloadName(basename(url.pathname));
    if (riskyExtension(proposed)) throw new RecoveryRejected('Use the ordinary download for this file type.');
    this.openingRecovery.add(window);
    let target: Electron.SaveDialogReturnValue;
    try {
      target = await dialog.showSaveDialog(window, { title, defaultPath: join(app.getPath('downloads'), proposed),
        properties: ['showOverwriteConfirmation', 'dontAddToRecent'] });
    } finally { this.openingRecovery.delete(window); }
    if (!current() || target.canceled || !target.filePath || this.recoveryRuns.size >= 4) return false;
    if (riskyExtension(target.filePath)) throw new RecoveryRejected('Use the ordinary download for this file type.');
    const id = randomUUID();
    const record: DownloadRecord = { id, profile, filename: basename(target.filePath), path: target.filePath,
      engine: 'legacy', route: 'chromium-recovery', limitKiB: settings.downloadLimitKiB,
      startedAt: Date.now(), received: 0, total: 0, status: 'progressing', speed: null, eta: null, canResume: false };
    this.regular.set(id, record);
    this.runRecovery(record, { url, automatic });
    return true;
  }

  private runRecovery(record: DownloadRecord, options: { url?: URL; automatic?: boolean; mayConnect?: () => boolean } = {}): void {
    if (!this.recovery || this.recoveryRuns.has(record.id)) return;
    const recovery = this.recovery;
    const run: RecoveryRun = { controller: new AbortController() };
    this.recoveryRuns.set(record.id, run);
    const update = (patch: Partial<DownloadRecord>, persist = true) => {
      const latest = this.regular.get(record.id);
      if (this.closed || !latest) return;
      this.regular.set(record.id, { ...latest, ...patch });
      this.emit(persist);
    };
    update({ status: 'progressing', canResume: false, interruption: undefined });
    const signal = AbortSignal.any([run.controller.signal, AbortSignal.timeout(15 * 60 * 1000)]);
    const progress = (received: number, total: number) => update({ received, total }, received === 0 || received === total);
    const transfer = options.url ? recovery.start(record, options.url, record.limitKiB ?? 0, signal, progress, options.automatic) :
      recovery.resume(record, signal, progress, options.mayConnect);
    void transfer.then(() => update({ status: 'completed', canResume: false }), async (error: unknown) => {
      const checkpoint = await recovery.inspect(record);
      const keep = run.stopping !== 'cancelled' && !(error instanceof RecoveryRejected) && Boolean(checkpoint?.received);
      if (!keep) await recovery.discard(record);
      update({ status: run.stopping === 'cancelled' ? 'cancelled' : run.stopping === 'paused' && keep ? 'paused' : 'interrupted',
        ...(checkpoint ? { received: checkpoint.received, total: checkpoint.total } : {}), canResume: keep,
        interruption: keep || run.stopping === 'cancelled' ? undefined : 'transfer-ended' });
    }).finally(() => this.recoveryRuns.delete(record.id)).catch(() => undefined);
  }

  close(): void {
    this.closed = true;
    for (const run of this.recoveryRuns.values()) run.controller.abort();
  }

  attach(session: Session, identify: (contents: WebContents) => DownloadOwner | undefined): void {
    if (this.sessions.has(session)) return;
    const listener = (event: Electron.Event, item: DownloadItem, contents: WebContents) => {
      const owner = contents && !contents.isDestroyed() ? identify(contents) : undefined;
      const protocol = URL.parse(item.getURL())?.protocol;
      if (!owner || owner.window.isDestroyed() || !['https:', 'http:', 'blob:'].includes(protocol ?? '') ||
        this.active.size >= 32 || !item.hasUserGesture()) {
        event.preventDefault();
        return;
      }
      const id = randomUUID();
      const filename = safeDownloadName(item.getFilename());
      const source = URL.parse(item.getURL())?.origin;
      const origin = source && /^https?:\/\//iu.test(source) && source.length <= 8192 ? source : null;
      const extension = owner.warnings !== false ? riskyExtension(filename) : undefined;
      const engine = owner.engine ?? defaultSettings.downloadEngine;
      const limitKiB = protocol !== 'blob:' && isDownloadLimit(owner.limitKiB) ? owner.limitKiB : 0;
      item.setSaveDialogOptions({
        title: (extension ? riskTitles : saveTitles)[owner.language ?? 'en'], defaultPath: join(app.getPath('downloads'), filename),
        properties: ['showOverwriteConfirmation', 'dontAddToRecent'],
      });
      const active: ActiveDownload = { item, owner, contentsId: contents.id, lastEmission: 0, origin,
        ...(limitKiB ? { pacing: { limitKiB, restart: false, held: false, manual: false, updating: false } } : {}),
      };
      this.active.set(id, active);
      this.records(owner.private).set(id, {
        id, profile: owner.profile, filename, path: '', received: 0, total: safeCount(item.getTotalBytes()),
        status: 'progressing', startedAt: Date.now(), speed: null, eta: null, canResume: false,
        engine, route: engine === 'legacy' ? 'legacy' : 'chromium-fallback', limitKiB,
        ...(extension ? { risk: { origin, extension } } : {}),
      });
      const update = (_event: Electron.Event, state: 'progressing' | 'interrupted') => {
        this.pace(id, active, state);
        if (this.active.get(id) === active) this.refresh(id, active, state);
      };
      item.on('updated', update);
      item.once('done', (_event, state) => {
        item.removeListener('updated', update);
        this.active.delete(id);
        this.clearRateTimer(active.pacing);
        this.refresh(id, active, state, true);
      });
      if (engine === 'sade' && protocol !== 'blob:' && limitKiB === 0) {
        active.sadeEnabled = enableSadeDownload(item);
      }
      this.emit(!owner.private);
    };
    this.sessions.set(session, listener);
    session.on('will-download', listener);
  }

  detach(session: Session): void {
    const listener = this.sessions.get(session);
    if (!listener) return;
    session.removeListener('will-download', listener);
    this.sessions.delete(session);
  }

  private records(isPrivate: boolean): Map<string, DownloadRecord> {
    return isPrivate ? this.privateRecords : this.regular;
  }

  private clearRateTimer(pacing?: RatePacing): void {
    if (!pacing?.timer) return;
    clearTimeout(pacing.timer);
    pacing.timer = undefined;
  }

  private pace(id: string, active: ActiveDownload, state: DownloadRecord['status']): void {
    const { item, pacing } = active;
    if (!pacing || pacing.updating || this.active.get(id) !== active) return;
    this.clearRateTimer(pacing);
    if (state !== 'progressing') {
      pacing.held = false;
      pacing.manual = false;
      pacing.restart = true;
      pacing.budget = undefined;
      return;
    }
    if (pacing.manual || !isAbsolute(item.getSavePath()) || (item.isPaused() && !pacing.held)) return;

    pacing.updating = true;
    try {
      const now = performance.now();
      const received = safeCount(item.getReceivedBytes());
      pacing.budget ??= new DownloadRateBudget(pacing.limitKiB, now, pacing.restart ? received : 0);
      pacing.budget.sample(now, received);
      if (pacing.held && !item.isPaused()) pacing.held = false;
      if (pacing.held && pacing.budget.waitMs === 0 && item.canResume()) {
        pacing.held = false;
        pacing.budget.release();
        item.resume();
      } else if (!pacing.held && pacing.budget.hold) {
        // Electron can re-enter the updated listener before this call returns.
        const total = safeCount(item.getTotalBytes());
        pacing.budget.holdForNextRead(total > received ? total - received : undefined);
        pacing.held = true;
        item.pause();
      }
    } finally { pacing.updating = false; }

    if (this.active.get(id) !== active || item.getState() !== 'progressing' || pacing.manual) return;
    const delay = pacing.held ? Math.min(1000, Math.max(40, pacing.budget.waitMs)) : 40;
    pacing.timer = setTimeout(() => {
      pacing.timer = undefined;
      if (this.active.get(id) === active) this.pace(id, active, item.getState());
    }, delay);
    pacing.timer.unref();
  }

  private sorted(records: Map<string, DownloadRecord>): DownloadRecord[] {
    return [...records.values()].sort((a, b) => b.startedAt - a.startedAt);
  }

  private emit(persist: boolean): void {
    for (const records of [this.regular, this.privateRecords]) {
      for (const record of this.sorted(records).slice(historyLimit)) {
        if (!this.active.has(record.id) && !this.recoveryRuns.has(record.id)) {
          records.delete(record.id);
          if (record.route === 'chromium-recovery') void this.recovery?.discard(record);
        }
      }
    }
    this.onChange(this.sorted(this.regular).map(record => ({ ...record })), persist);
  }

  list(profile: string, isPrivate: boolean): DownloadRecord[] {
    return this.sorted(this.records(isPrivate)).filter(record => record.profile === profile).map(record => ({ ...record }));
  }

  private refresh(id: string, active: ActiveDownload, state: DownloadRecord['status'], terminal = false, force = false): void {
    const records = this.records(active.owner.private);
    const record = records.get(id);
    if (!record) return;
    const item = active.item;
    const status = !terminal && state === 'progressing' && item.isPaused() && !active.pacing?.held ? 'paused' : state;
    const received = safeCount(item.getReceivedBytes());
    const total = safeCount(item.getTotalBytes());
    const speed = status === 'progressing' && !active.pacing?.held ? safeCount(item.getCurrentBytesPerSecond()) || null : null;
    const savePath = item.getSavePath();
    const path = savePath && isAbsolute(savePath) ? savePath : record.path;
    const filename = path ? basename(path).slice(0, 512) : record.filename;
    const extension = active.owner.warnings !== false ? riskyExtension(filename) : undefined;
    const sade = active.sadeEnabled ? readSadeDownloadState(item) : undefined;
    const route = sade ? 'sade' : record.route;
    const changedStatus = record.status !== status || record.path !== path || record.route !== route;
    const canResume = !terminal && ['paused', 'interrupted'].includes(status) && item.canResume();
    records.set(id, {
      ...record, filename, path, received, total, status, speed,
      ...(active.sadeEnabled ? { route, sade: terminal ? undefined : sade } : {}),
      risk: extension ? { origin: active.origin, extension } : undefined,
      eta: speed && total > received ? Math.ceil((total - received) / speed) : null,
      canResume,
      interruption: status === 'interrupted' && !canResume ? 'transfer-ended' : undefined,
    });
    const now = Date.now();
    if (terminal || changedStatus || force || now - active.lastEmission >= 300) {
      active.lastEmission = now;
      this.emit(!active.owner.private && (terminal || changedStatus));
    }
    if (terminal && status === 'completed' && extension && path) {
      const downloaded = records.get(id);
      void verifiedDownloadPublisher(path).then((publisher) => {
        if (!publisher || !downloaded?.risk || records.get(id) !== downloaded) return;
        records.set(id, { ...downloaded, risk: { ...downloaded.risk, publisher } });
        this.emit(!active.owner.private);
      }).catch(() => undefined);
    }
  }

  isDownloading(contents: WebContents): boolean {
    return [...this.active.values()].some(download => download.contentsId === contents.id);
  }

  async act(id: string, operation: Operation, profile: string, isPrivate: boolean): Promise<void> {
    const record = this.records(isPrivate).get(id);
    if (!record || record.profile !== profile) throw new Error('The download is unavailable in this profile.');
    if (operation === 'reveal') {
      if (record.status !== 'completed' || !record.path || !isAbsolute(record.path)) throw new Error('The saved file is unavailable.');
      const entry = await lstat(record.path).catch(() => null);
      if (!entry?.isFile()) throw new Error('The saved file could not be found.');
      shell.showItemInFolder(record.path);
      return;
    }
    if (!isPrivate && record.route === 'chromium-recovery') {
      const run = this.recoveryRuns.get(id);
      if (operation === 'resume' && record.canResume && !run && this.recoveryRuns.size < 4) {
        this.runRecovery(record);
      } else if (run && (operation === 'pause' || operation === 'cancel')) {
        await this.recovery?.disableAutomatic(record);
        run.stopping = operation === 'pause' ? 'paused' : 'cancelled';
        run.controller.abort();
      } else if (operation === 'cancel' && record.canResume && !run) {
        await this.recovery?.discard(record);
        this.regular.set(id, { ...record, status: 'cancelled', canResume: false, interruption: undefined });
        this.emit(true);
      } else throw new Error('This recovery download is unavailable.');
      return;
    }
    const active = this.active.get(id);
    if (!active) throw new Error('The download has already ended.');
    const item = active.item;
    switch (operation) {
      case 'pause':
        if (record.status !== 'progressing') throw new Error('The download cannot be paused now.');
        if (active.pacing) {
          active.pacing.manual = true;
          active.pacing.held = false;
          this.clearRateTimer(active.pacing);
        }
        if (!item.isPaused()) item.pause();
        break;
      case 'resume':
        if (!record.canResume || !item.canResume()) throw new Error('The download cannot be resumed.');
        if (active.pacing) {
          active.pacing.manual = false;
          active.pacing.budget?.release();
        }
        item.resume();
        break;
      case 'cancel':
        item.cancel();
        return;
    }
    if (this.active.has(id)) this.refresh(id, active, item.getState(), false, true);
  }

  forget(profile: string, isPrivate: boolean): void {
    const records = this.records(isPrivate);
    for (const [id, record] of records) {
      if (record.profile === profile && !this.active.has(id) && !this.recoveryRuns.has(id)) {
        records.delete(id);
        if (record.route === 'chromium-recovery') void this.recovery?.discard(record);
      }
    }
    this.emit(!isPrivate);
  }

  clearPrivate(profile: string): void {
    for (const [id, record] of this.privateRecords) {
      if (record.profile !== profile) continue;
      this.privateRecords.delete(id);
      const active = this.active.get(id);
      this.clearRateTimer(active?.pacing);
      active?.item.cancel();
    }
    this.emit(false);
  }
}
