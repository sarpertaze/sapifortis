import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  app, dialog, ipcMain, nativeTheme, net, powerMonitor, safeStorage, session,
  type IpcMainEvent, type IpcMainInvokeEvent, type Session, type WebContents,
} from 'electron';
import { channels, type AppData, type ProcessSummary, type Snapshot } from '../shared/contracts';
import { BrowserWindowController, type BrowserTab } from './window';
import { chromeUrl, serveChrome } from './chrome-protocol';
import { DownloadCenter } from './downloads';
import { DownloadRecovery } from './download-recovery';
import { ExtensionManager } from './extensions';
import { acceptLanguages } from './messages';
import { MemoryGovernor } from './memory-governor';
import { KeepActiveSlots } from './keep-active';
import { BrowserAi } from './local-ai';
import { defaultMemoryMode } from '../shared/memory-profiles';
import { TabInactivity } from './tab-inactivity';
import { PasswordVault } from './password-transfer';
import { originOf, parseAction } from './policy';
import { PrivacyShield } from './privacy';
import { ReleaseChecks } from './release-checks';
import { ResearchControl } from './research-control';
import { embeddedLanguagePublicKey, LanguageStore } from './language-store';
import { TranslationController } from './translation-controller';
import { TranslationPairStore } from './translation-pair-store';
import { coreLanguage, isOptionalDisplayLocale, type CoreDisplayLocale, type DisplayLocale } from '../shared/language-packs';
import { Vault } from './vault';
import { loadWindowsResources } from './windows-resources';
import { configureDns, graphicsStatus } from './device-controls';
import { chromiumAssetFetch } from './asset-network';
import type { AssetFetch } from './asset-transfer';

export interface Profile {
  key: string;
  private: boolean;
  session: Session;
  ready: Promise<void>;
  ephemeralExemptions: Set<string>;
}

export class Desktop {
  readonly windows = new Set<BrowserWindowController>();
  readonly pages = new Map<number, { window: BrowserWindowController; tab: BrowserTab; profile: Profile }>();
  readonly profiles = new Map<string, Profile>();
  readonly vault: Vault;
  readonly chrome: Session;
  readonly downloads: DownloadCenter;
  readonly privacy: PrivacyShield;
  readonly extensions: ExtensionManager;
  readonly memory: MemoryGovernor;
  readonly inactivity: TabInactivity;
  readonly keepActive: KeepActiveSlots;
  readonly ai: BrowserAi;
  readonly research = new ResearchControl();
  readonly languages: LanguageStore;
  readonly offlineTranslation: TranslationController;
  readonly suggestedLocale: CoreDisplayLocale;
  readonly fetchModelAsset: AssetFetch;
  readonly releases = new ReleaseChecks(app.getVersion(), () => this.publish(), (url, options) => net.fetch(url, options));
  readonly dns: Snapshot['dns'];
  gpu: Snapshot['gpu'] = null;
  private readonly resourceStreaks = new Map<number, { createdAt: number; cpu: number; memory: number }>();
  private gpuSamplePending = false;
  private closed = false;
  private readonly mediaPages = new Set<BrowserTab>();
  readonly passwords: PasswordVault;
  readonly windowsResources: ReturnType<typeof loadWindowsResources>;
  readonly icon: string;
  data: AppData;
  private timer: NodeJS.Timeout | undefined;
  private resourceTimer: NodeJS.Timeout;
  private readonly pressureReader: { read(): number; close(): void } | undefined;
  private languagePreferences: string;
  private verifyingTransfer = false;
  primary: BrowserWindowController | undefined;

  constructor(readonly directory: string, readonly project: string,
    readonly canRecyclePage?: (contents: WebContents) => boolean) {
    const resource = (packaged: string, local: string) => app.isPackaged
      ? path.join(process.resourcesPath, packaged) : path.join(project, local);
    this.icon = resource('sapifortis.ico', 'assets/branding/sapifortis.ico');
    this.vault = new Vault(directory);
    this.data = this.vault.load();
    this.dns = configureDns(this.data.settings);
    this.keepActive = new KeepActiveSlots(this.data.keepActiveTabs);
    this.inactivity = new TabInactivity(defaultMemoryMode);
    this.passwords = new PasswordVault(directory, safeStorage);
    this.languagePreferences = this.websiteLanguageSignature();
    const systemLanguage = app.getPreferredSystemLanguages()[0]?.toLowerCase().split('-')[0];
    this.suggestedLocale = systemLanguage === 'tr' || systemLanguage === 'sv' ? systemLanguage : 'en-US';
    this.languages = new LanguageStore(path.join(directory, 'language-packs'),
      app.isPackaged ? path.join(process.resourcesPath, 'languages') : undefined, embeddedLanguagePublicKey());
    const addonPath = resource('sapifortis-core.node', 'native/sapifortis-core.node');
    this.windowsResources = loadWindowsResources(addonPath);
    this.memory = new MemoryGovernor(defaultMemoryMode, this.windowsResources.unrestrictedNetwork);
    const assets = session.fromPartition('sapifortis-model-assets', { cache: false });
    assets.setPermissionCheckHandler(() => false);
    assets.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    assets.on('will-download', event => event.preventDefault());
    this.fetchModelAsset = chromiumAssetFetch(assets);
    const recoveryTransport = session.fromPartition('sapifortis-download-recovery', { cache: false });
    recoveryTransport.setPermissionCheckHandler(() => false);
    recoveryTransport.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    recoveryTransport.on('will-download', event => event.preventDefault());
    this.offlineTranslation = new TranslationController(new TranslationPairStore(path.join(directory, 'translation-pairs'), this.fetchModelAsset,
      () => this.data.settings.downloadLimitKiB, () => this.publish(), resource('translation-core', 'native/translation-core')));
    this.ai = new BrowserAi(this, path.join(directory, 'ai', 'models'), resource('ai/sapifortis-ai.exe', 'native/ai/sapifortis-ai.exe'), {
      fetch: this.fetchModelAsset, rateLimitKiB: () => this.data.settings.downloadLimitKiB,
    });
    try {
      const Notifications = this.windowsResources.SystemMemoryNotifications;
      this.pressureReader = Notifications ? new Notifications() : undefined;
    } catch {
      this.pressureReader = undefined;
    }
    this.downloads = new DownloadCenter((records, persist) => {
      this.data.downloads = records;
      if (persist) this.scheduleSave();
      this.refreshInactivity();
      this.publish();
    }, this.data.downloads, new DownloadRecovery(path.join(directory, 'download-recovery'), this.windowsResources,
      chromiumAssetFetch(recoveryTransport, true)), () => this.primary?.profile.key);
    this.privacy = new PrivacyShield({
      addonPath,
      filtersPath: resource('sapifortis-network.txt', 'assets/filters/sapifortis-network.txt'),
      isEnabled: () => this.data.privacyEnabled,
      exceptions: (profile) => this.data.privacyExceptions[profile] ?? [],
      onBlocked: () => this.publish(),
    });
    this.extensions = new ExtensionManager({
      directory: path.join(directory, 'extensions'),
      records: () => this.data.extensions,
      save: (records) => {
        this.data.extensions = records;
        this.scheduleSave();
        this.publish();
      },
    });
    this.chrome = session.fromPartition('sapifortis-app-shell', { cache: false });
    this.chrome.setPermissionCheckHandler(() => false);
    this.chrome.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    this.chrome.on('will-download', (event) => event.preventDefault());
    serveChrome(this.chrome, path.join(project, 'dist/shell'));
    this.setupIpc();
    this.ai.initialize();
    void this.languages.snapshot(this.data.settings.displayLocale).then(() => this.publish()).catch(() => undefined);
    void this.offlineTranslation.store.inspect().catch(() => undefined);
    app.on('gpu-info-update', this.updateGraphics);
    this.updateGraphics();
    this.updatePower();
    powerMonitor.on('on-ac', this.updatePower);
    powerMonitor.on('on-battery', this.updatePower);
    powerMonitor.on('suspend', this.suspend);
    powerMonitor.on('resume', this.resume);
    this.sampleResources();
    this.resourceTimer = setInterval(() => this.sampleResources(), 2_000);
    this.resourceTimer.unref();
    nativeTheme.on('updated', () => {
      for (const window of this.windows) window.paintTitleBar();
      this.publish();
    });
  }

  createWindow(isPrivate = false): BrowserWindowController {
    const promote = !isPrivate && !this.primary;
    const controller = new BrowserWindowController(this, isPrivate, promote);
    this.windows.add(controller);
    if (promote) this.primary = controller;
    controller.start();
    return controller;
  }

  closeWindow(window: BrowserWindowController): void {
    this.windows.delete(window);
    this.ai.closeWindow(window);
    this.memory.cancelHint(window);
    if (this.primary === window) this.primary = undefined;
    if (window.private) {
      const profile = window.profile;
      this.downloads.clearPrivate(profile.key);
      this.downloads.detach(profile.session);
      this.privacy.detach(profile.session);
      this.privacy.forgetProfile(profile.key);
      profile.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      profile.session.setPermissionCheckHandler(() => false);
      this.profiles.delete(profile.key);
      this.memory.forgetProfile(profile.key);
      void profile.session.clearStorageData().catch(() => undefined);
    }
  }

  getProfile(key: string, isPrivate = false): Profile {
    const existing = this.profiles.get(key);
    if (existing) return existing;
    const browsing = session.fromPartition(isPrivate ? key : `persist:sapifortis-${key}`, { cache: !isPrivate });
    const profile: Profile = { key, private: isPrivate, session: browsing, ready: Promise.resolve(), ephemeralExemptions: new Set() };
    this.profiles.set(key, profile);
    this.applyLanguage(profile);
    this.privacy.attach(browsing, key, (id) => {
      const owner = this.pages.get(id);
      return owner?.profile === profile ? owner.tab.pendingUrl || owner.tab.state.url : undefined;
    }, (id, url, method) => {
      const owner = this.pages.get(id);
      return owner?.profile === profile ? owner.window.httpsNavigation(owner.tab, url, method) : {};
    });
    this.downloads.attach(browsing, (contents) => {
      const owner = this.pages.get(contents.id);
      if (owner?.profile !== profile || owner.window.win.isDestroyed()) return;
      return { profile: key, private: isPrivate, window: owner.window.win, language: this.data.settings.language,
        warnings: this.data.settings.riskyDownloadWarnings, engine: this.data.settings.downloadEngine,
        limitKiB: this.data.settings.downloadLimitKiB };
    });
    browsing.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      const owner = contents ? this.pages.get(contents.id) : undefined;
      const source = originOf(requestingOrigin);
      if (permission === 'fullscreen') return Boolean(owner?.profile === profile && source && owner.window.allowHtmlFullscreen(owner.tab));
      return Boolean(owner?.profile === profile && details?.isMainFrame && source &&
        owner.window.permissionAllowed(owner.tab, permission, source));
    });
    browsing.setPermissionRequestHandler((contents, permission, callback, details) => {
      const owner = this.pages.get(contents.id);
      const source = originOf(details.requestingUrl);
      if (permission === 'fullscreen') {
        callback(Boolean(owner?.profile === profile && source && owner.window.allowHtmlFullscreen(owner.tab)));
        return;
      }
      if (owner?.profile !== profile || !details.isMainFrame || !source) {
        callback(false);
        return;
      }
      owner.window.requestPermission(owner.tab, permission, source,
        'mediaTypes' in details ? details.mediaTypes : undefined, callback);
    });
    browsing.setDevicePermissionHandler(() => false);
    browsing.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    browsing.on('select-hid-device', (event, _details, callback) => { event.preventDefault(); callback(); });
    browsing.on('select-serial-port', (event, _ports, _contents, callback) => { event.preventDefault(); callback(''); });
    browsing.on('select-usb-device', (event, _details, callback) => { event.preventDefault(); callback(); });
    profile.ready = Promise.all([
      this.privacy.ready,
      isPrivate ? Promise.resolve() : this.extensions.mount(browsing, key),
    ]).then(() => undefined, () => undefined);
    return profile;
  }

  createPrivateProfile(): Profile {
    return this.getProfile(`private-${randomUUID()}`, true);
  }

  get effectiveDisplayLocale(): DisplayLocale {
    const requested = this.data.settings.displayLocale;
    return isOptionalDisplayLocale(requested) && !this.languages.dictionary(requested) ? 'en-US' : requested;
  }

  applyLanguage(profile: Profile): void {
    const { siteLanguage, spellcheckEnabled, spellcheckLanguages } = this.data.settings;
    const accepted = siteLanguage === 'tr' || siteLanguage === 'sv' || siteLanguage === 'en-US'
      ? acceptLanguages[coreLanguage(siteLanguage)] : Array.from(new Set([siteLanguage, siteLanguage.split('-')[0], 'en'])).join(',');
    profile.session.setUserAgent(profile.session.getUserAgent(), accepted);
    profile.session.setSpellCheckerEnabled(spellcheckEnabled);
    if (spellcheckEnabled) {
      const available = profile.session.availableSpellCheckerLanguages;
      const dictionaries = spellcheckLanguages.flatMap(locale => {
        const selected = available.find(code => code === locale) ?? available.find(code => code.split('-')[0] === locale);
        return selected ? [selected] : [];
      });
      profile.session.setSpellCheckerLanguages(Array.from(new Set(dictionaries)));
    }
  }

  private websiteLanguageSignature(): string {
    const { siteLanguage, spellcheckEnabled, spellcheckLanguages } = this.data.settings;
    return JSON.stringify([siteLanguage, spellcheckEnabled, spellcheckLanguages]);
  }

  updatePresentation(): void {
    if (!this.data.settings.resourceAlerts) {
      this.resourceStreaks.clear();
      for (const window of this.windows) window.setResourceAlert(null);
    }
    this.refreshInactivity();
    const languagePreferences = this.websiteLanguageSignature();
    if (this.languagePreferences !== languagePreferences) {
      this.languagePreferences = languagePreferences;
      for (const profile of this.profiles.values()) this.applyLanguage(profile);
    }
    for (const window of this.windows) window.paintTitleBar();
    this.publish();
  }

  scheduleSave(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      try { this.vault.save(this.data); } catch {
        for (const window of this.windows) window.reportStorageFailure();
      }
    }, 175);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.vault.save(this.data);
  }

  close(): void {
    this.closed = true;
    this.ai.close();
    this.offlineTranslation.close();
    this.downloads.close();
    app.removeListener('gpu-info-update', this.updateGraphics);
    this.releases.close();
    clearInterval(this.resourceTimer);
    powerMonitor.removeListener('on-ac', this.updatePower);
    powerMonitor.removeListener('on-battery', this.updatePower);
    powerMonitor.removeListener('suspend', this.suspend);
    powerMonitor.removeListener('resume', this.resume);
    this.memory.close();
    this.inactivity.setSuspended(true);
    this.pressureReader?.close();
    this.passwords.close();
    try { this.flush(); } finally { this.vault.close(); }
  }

  async verifyTransfer(window: BrowserWindowController, message: string) {
    const verify = this.windowsResources.verifyWindowsUser;
    if (!verify || this.verifyingTransfer || window.private || window.win.isDestroyed() || !window.win.isVisible()) return 'unavailable';
    this.verifyingTransfer = true;
    try {
      const handle = window.win.getNativeWindowHandle();
      const decision = await verify(handle, message);
      if (decision !== 'unavailable') return decision;
      const lockdown = this.windowsResources.verifyWindowsUnlock;
      if (!lockdown || window.win.isDestroyed() || !window.win.isVisible() ||
          !this.windowsResources.windowsLockVerificationAvailable?.(handle)) return 'unavailable';
      const result = await dialog.showMessageBox(window.win, {
        type: 'question', message: window.t('lockVerificationQuestion'),
        detail: `${message}\n\n${window.t('lockVerificationDetail')}`,
        buttons: [window.t('cancel'), window.t('lockVerificationContinue')],
        defaultId: 0, cancelId: 0, noLink: true,
      });
      if (result.response !== 1 || window.win.isDestroyed() || !window.win.isVisible()) return 'denied';
      return await lockdown(handle);
    }
    catch { return 'unavailable'; }
    finally { this.verifyingTransfer = false; }
  }

  private updatePower = (): void => {
    this.memory.setBattery(powerMonitor.isOnBatteryPower());
    this.publishMemory();
  };

  private suspend = (): void => {
    this.ai.stop();
    this.memory.setSuspended(true);
    this.inactivity.setSuspended(true);
    this.publishMemory();
  };

  private resume = (): void => {
    this.memory.setSuspended(false);
    this.inactivity.setSuspended(false);
    this.refreshInactivity();
    this.updatePower();
  };

  private publishMemory(): void {
    for (const window of this.windows) if (window.panel === 'resources' || window.panel === 'settings') window.notify();
  }

  readonly keepActiveCapacity = 0;

  refreshInactivity(): void {
    for (const window of this.windows) window.refreshInactivity();
  }

  keepActiveChanged(persist = true): void {
    if (persist) {
      this.data.keepActiveTabs = this.keepActive.saved;
      this.scheduleSave();
    }
    this.refreshInactivity();
    this.publish();
  }

  updateMediaPriority(tab: BrowserTab, active: boolean): void {
    const previous = this.memory.mediaPriority;
    if (active) this.mediaPages.add(tab);
    else this.mediaPages.delete(tab);
    this.memory.setMediaActive(this.mediaPages.size > 0);
    if (previous !== this.memory.mediaPriority) this.publish();
  }

  private sampleResources(): void {
    if (this.memory.samplePressure(this.pressureReader?.read() ?? -1)) {
      if (this.memory.summary.pressure === 'low') this.ai.stop();
      this.publish();
    }
    const monitors = [...this.windows].filter((window) =>
      window.panel === 'resources' && !window.win.isDestroyed() && window.win.isVisible() && !window.win.isMinimized());
    const watch = this.data.settings.resourceAlerts && [...this.windows].some(window =>
      !window.private && !window.win.isDestroyed() && window.win.isVisible() && !window.win.isMinimized());
    if (!watch && this.resourceStreaks.size) this.resourceStreaks.clear();
    if (!monitors.length && !watch) return;
    const metrics = this.refreshResources();
    for (const window of monitors) window.setResourceSample(metrics);
    if (watch) this.updateResourceAlerts(metrics);
  }

  private updateGraphics = (): void => {
    if (this.closed || this.gpuSamplePending) return;
    this.gpuSamplePending = true;
    void graphicsStatus().then((gpu) => {
      if (this.closed) return;
      this.gpu = gpu;
      this.publishMemory();
    }).catch(() => undefined).finally(() => { this.gpuSamplePending = false; });
  };

  private updateResourceAlerts(metrics: ProcessSummary[]): void {
    const activePids = new Set<number>();
    const background = new Map<number, { window: BrowserWindowController; tab: BrowserTab }[]>();
    for (const { window, tab } of this.pages.values()) {
      const contents = tab.view?.webContents;
      if (!contents || contents.isDestroyed()) continue;
      const pid = contents.getOSProcessId();
      if (pid <= 0) continue;
      if (window.private || window.active === tab || window.split === tab.state.id) activePids.add(pid);
      else {
        const group = background.get(pid) ?? [];
        group.push({ window, tab });
        background.set(pid, group);
      }
    }
    const next = new Map<number, { createdAt: number; cpu: number; memory: number }>();
    const alerts = new Map<BrowserWindowController, NonNullable<Snapshot['resourceAlert']>>();
    for (const process of metrics) {
      const owners = background.get(process.pid);
      if (!owners || activePids.has(process.pid)) continue;
      const previous = this.resourceStreaks.get(process.pid);
      const same = previous?.createdAt === process.createdAt ? previous : undefined;
      const cpu = process.cpu >= 25 ? Math.min(3, (same?.cpu ?? 0) + 1) : 0;
      const memory = this.memory.summary.pressure === 'low' && (process.memoryKiB ?? 0) >= 256 * 1024
        ? Math.min(3, (same?.memory ?? 0) + 1) : 0;
      next.set(process.pid, { createdAt: process.createdAt, cpu, memory });
      if (cpu < 3 && memory < 3) continue;
      for (const { window, tab } of owners) {
        if (!window.tabs.includes(tab)) continue;
        const alert = alerts.get(window) ?? { kind: 'memory', tabIds: [] };
        if (cpu >= 3) alert.kind = 'cpu';
        alert.tabIds.push(tab.state.id);
        alerts.set(window, alert);
      }
    }
    this.resourceStreaks.clear();
    for (const [pid, streak] of next) this.resourceStreaks.set(pid, streak);
    for (const window of this.windows) window.setResourceAlert(alerts.get(window) ?? null);
  }

  recordVisit(tab: BrowserTab): void {
    if (tab.profile.private || !tab.state.url) return;
    const entry = {
      id: randomUUID(), profile: tab.profile.key, url: tab.state.url,
      title: tab.state.title.slice(0, 500), visitedAt: Date.now(),
    };
    const last = this.data.history[0];
    if (last?.url === entry.url && last.profile === entry.profile && entry.visitedAt - last.visitedAt < 500) {
      tab.visitId = last.id;
      return;
    }
    tab.visitId = entry.id;
    this.data.history = [entry, ...this.data.history].slice(0, 5_000);
    this.scheduleSave();
  }

  refreshResources(): ProcessSummary[] {
    return app.getAppMetrics().map((metric) => ({
      type: metric.type, pid: metric.pid,
      memoryKiB: metric.memory?.workingSetSize ?? null, cpu: metric.cpu.percentCPUUsage,
      privateCommitKiB: metric.memory?.privateBytes ?? null, createdAt: metric.creationTime,
    }));
  }

  sharedPageProcesses(): ReadonlySet<number> {
    const seen = new Set<number>();
    const shared = new Set<number>();
    for (const { tab } of this.pages.values()) {
      const contents = tab.view?.webContents;
      if (!contents || contents.isDestroyed()) continue;
      const pid = contents.getOSProcessId();
      if (pid <= 0) continue;
      if (seen.has(pid)) shared.add(pid);
      seen.add(pid);
    }
    return shared;
  }

  publish(): void {
    for (const window of this.windows) window.notify();
  }

  private setupIpc(): void {
    const authenticated = (event: IpcMainInvokeEvent | IpcMainEvent): BrowserWindowController | undefined => {
      const window = [...this.windows].find((candidate) => candidate.shell.webContents === event.sender);
      const sender = event.senderFrame;
      if (!window || !sender || sender.parent || sender.url !== chromeUrl) return;
      const top = event.sender.mainFrame;
      return sender.processId === top.processId && sender.routingId === top.routingId ? window : undefined;
    };
    ipcMain.handle(channels.getState, (event, scope: unknown) => {
      const window = authenticated(event);
      if (!window) throw new Error('IPC deauthorized.');
      return window.snapshot(scope === 'display' ? 'display' : 'full');
    });
    ipcMain.handle(channels.action, async (event, payload: unknown) => {
      const window = authenticated(event);
      if (!window) return { ok: false };
      const action = parseAction(payload);
      return action ? window.invoke(action) : window.failure('invalidAction');
    });
    ipcMain.handle(channels.aiVision, (event, kind: unknown, file: unknown) => {
      const window = authenticated(event);
      if (window && kind === 'image' && file === null) return this.ai.detachVision(window);
      if (!window || (kind !== 'image' && kind !== 'projector') || typeof file !== 'string' ||
        !file.length || file.length > 32_760 || file.includes('\0')) return { ok: false };
      return this.ai.attachVision(window, kind, file);
    });
    ipcMain.on(channels.layout, (event, rect: unknown) => authenticated(event)?.receiveLayout(rect));
  }
}
