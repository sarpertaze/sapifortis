import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  app, BaseWindow, clipboard, dialog, Menu, nativeTheme, WebContentsView,
  type Event, type Input, type MenuItemConstructorOptions, type WebContents,
} from 'electron';
import {
  channels, themePalettes, type Action, type ActionResult, type Bookmark, type FocusTarget, type Layout, type Panel,
  type PdfDocument, type PermissionPrompt, type ProcessSummary, type ReaderArticle, type ResourceSummary, type SavedTab, type SensitivePermission,
  type SearchEngine, type Snapshot, type TabState, type WidgetId, type Workspace,
} from '../shared/contracts';
import type { TabLifecycle, TabProtection } from '../shared/memory-profiles';
import { savedSlotKey } from './keep-active';
import { chromeUrl } from './chrome-protocol';
import type { Desktop, Profile } from './desktop';
import { browserAction } from './window-actions';
import { message, type MessageKey } from './messages';
import { address, internalRoute, originOf, parseLayout, subframeAllowed, webUrl } from './policy';
import { preferredHttps } from '../shared/http-navigation';
import { homeProfile } from './home-profile';
import { aiLimits, type AiSelection, type AiSelectionTask } from '../shared/ai';
import { modelReady } from './ai-policy';
import { supportsSadeDownloads } from './sade-download';
import { hubAction, recheckHubRequest } from './revision-actions';
import { coreLanguage } from '../shared/language-packs';
import { helpAddress, type HelpTarget, type HelpTopic } from '../shared/help';
import { hostDocumentPictureInPicture, nativeDocumentPictureInPicture } from './document-pip';

export interface BrowserTab {
  state: TabState;
  profile: Profile;
  view: WebContentsView | null;
  contentsId?: number;
  slotKey: string;
  pendingUrl: string;
  httpsUpgrade?: { requested: string; target: string };
  sleep?: SleepingPage;
  sleepVeto?: number;
  sleepFormProtected?: boolean;
  lastGesture: number;
  playingMedia: number;
  mediaGranted: boolean;
  htmlFullscreen: boolean;
  unloaded: 'home' | 'lazy' | 'discarded' | 'inactive' | 'crashed';
  restoring: boolean;
  inactivityClose?: WebContents;
  openAfterClose?: { url?: string };
  inactivityVeto?: number;
  navigationVersion: number;
  faviconKey?: string;
  visitId?: string;
  faviconRequest?: AbortController;
}

interface SleepingPage {
  contents: WebContents;
  attached: boolean;
  confirmed: boolean;
  wakeRequested: boolean;
  freeze: Promise<boolean>;
  waking?: Promise<boolean>;
}

const protectedEditor = `document.designMode === 'on' || Boolean(document.querySelector(
  'form,input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],iframe,frame,object,embed'))`;

interface TabRoom {
  profile: Profile;
  tabs: BrowserTab[];
  active: string | null;
  split: string | null;
  closed: SavedTab[];
}

interface PendingPermission {
  prompt: PermissionPrompt;
  tab: BrowserTab;
  callback: (allow: boolean) => void;
  timer: NodeJS.Timeout;
}

const tabLimit = 120;
const cleanTitle = (value: string) => value.replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '').trim().slice(0, 500);
const securePreferences = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  // Electron presents video PiP but has no presenter for Chromium's document PiP windows.
  disableBlinkFeatures: 'DocumentPictureInPictureAPI',
  backgroundThrottling: true,
  devTools: false,
};

function newState(id: string = randomUUID(), url = ''): TabState {
  return {
    id, url, title: '', pinned: false, group: '', parentId: null, favicon: null,
    loading: false, error: null, discarded: Boolean(url), audible: false, audioMuted: false,
    canGoBack: false, canGoForward: false, zoom: 1,
    lifecycle: url ? 'lazy' : 'home', protections: [], originProtected: false,
    keepActive: 'none', eligibleIdleMs: null,
  };
}

function saveTab(tab: BrowserTab): SavedTab {
  const { id, url, title, pinned, group, parentId, protected: protectedTab } = tab.state;
  return { id, url, title, pinned, group, parentId, ...(protectedTab ? { protected: true } : {}) };
}

export class BrowserWindowController {
  readonly win: BaseWindow;
  readonly shell: WebContentsView;
  readonly rooms = new Map<string, TabRoom>();
  private readonly attached = new Set<WebContentsView>();
  private readonly slotNamespace = randomUUID();
  private readonly ephemeral: Profile | undefined;
  private readonly once = new Map<string, Set<string>>();
  private readonly privateHttpExceptions = new Set<string>();
  private permission: PendingPermission | undefined;
  private browserFullscreen = false;
  private fullscreenPage?: { tab: BrowserTab; restoreWindow: boolean };
  private documentPip?: { tab: BrowserTab; window: BaseWindow; contents: WebContents };
  private layout: Layout | null = null;
  private loaded = false;
  private disposed = false;
  private pendingNotify: NodeJS.Immediate | undefined;
  private findQuery = '';
  private storageFailure = false;
  private actionPending = false;
  readonly private: boolean;
  workspaceId: string;
  panel: Panel = 'browse';
  private helpTopic: HelpTopic | 'unavailable' | null = null;
  private helpTarget: HelpTarget | null = null;
  private helpNavigation = 0;
  reader: ReaderArticle | null = null;
  pdf: PdfDocument | null = null;
  resources: ProcessSummary[] = [];
  resourceSummary: ResourceSummary | null = null;
  private resourceAlert: Snapshot['resourceAlert'] = null;

  constructor(readonly desktop: Desktop, privateMode: boolean, readonly primary: boolean) {
    this.private = privateMode;
    this.workspaceId = desktop.data.workspaceId;
    this.ephemeral = privateMode ? desktop.createPrivateProfile() : undefined;
    this.win = new BaseWindow({
      width: 1320, height: 890, minWidth: 800, minHeight: 535, title: 'Sapifortis Browser',
      icon: desktop.icon, show: false, backgroundColor: '#1C1635',
      titleBarStyle: 'hidden', titleBarOverlay: { height: 44, color: '#1C1635', symbolColor: '#E8E5FA' },
    });
    this.shell = new WebContentsView({ webPreferences: {
      ...securePreferences,
      session: desktop.chrome,
      preload: path.join(desktop.project, 'dist/preload/index.cjs'),
    } });
    this.shell.setBackgroundColor('#1C1635');
    this.win.contentView.addChildView(this.shell);
    const chrome = this.shell.webContents;
    chrome.on('will-frame-navigate', (event) => { if (event.url !== chromeUrl) event.preventDefault(); });
    chrome.on('will-navigate', (event) => { if (event.url !== chromeUrl) event.preventDefault(); });
    chrome.on('will-redirect', (event) => event.preventDefault());
    chrome.setWindowOpenHandler(() => ({ action: 'deny' }));
    chrome.on('before-input-event', (event, input) => this.key(event, input));
    chrome.on('did-finish-load', () => {
      this.loaded = true;
      this.paintTitleBar();
      this.layoutViews();
      this.notify();
      this.win.show();
    });
    chrome.on('render-process-gone', () => {
      this.layout = null;
      this.layoutViews();
      if (!this.disposed) this.win.close();
    });
    this.win.on('resize', () => this.layoutViews());
    this.win.on('show', () => { this.layoutViews(); this.notify(); });
    this.win.on('restore', () => { this.layoutViews(); this.notify(); });
    this.win.on('minimize', () => { this.desktop.memory.cancelHint(this); this.layoutViews(); this.notify(); });
    this.win.on('hide', () => { this.desktop.memory.cancelHint(this); this.layoutViews(); this.notify(); });
    this.win.on('blur', () => this.desktop.memory.cancelHint(this));
    this.win.on('enter-full-screen', () => this.layoutViews());
    this.win.on('leave-full-screen', () => {
      this.browserFullscreen = false;
      this.leaveHtmlFullscreen(true);
      this.layoutViews();
      this.notify();
    });
    this.win.on('closed', () => this.dispose());
    this.switchWorkspace(this.workspaceId);
  }

  start(): void {
    this.layoutViews();
    void this.shell.webContents.loadURL(chromeUrl).catch(() => {
      if (!this.win.isDestroyed()) this.win.close();
      if (process.argv.includes('--temporary-profile') || process.env.SAPIFORTIS_TEST_PROFILE) app.exit(2);
    });
  }

  t(key: MessageKey): string {
    const displayLocale = this.desktop.effectiveDisplayLocale;
    const dictionary = this.desktop.languages.dictionary(displayLocale);
    return dictionary?.[message('en', key)] ?? message(coreLanguage(displayLocale), key);
  }

  failure(key: MessageKey): ActionResult {
    return { ok: false, message: this.t(key) };
  }

  reportStorageFailure(): void {
    this.storageFailure = true;
    this.notify();
  }

  private get room(): TabRoom {
    return this.rooms.get(this.workspaceId)!;
  }

  get profile(): Profile { return this.room.profile; }
  get tabs(): BrowserTab[] { return this.room.tabs; }
  get active(): BrowserTab | undefined { return this.tab(this.room.active ?? undefined); }
  get split(): string | null { return this.room.split; }

  tab(id?: string): BrowserTab | undefined {
    return this.tabs.find((candidate) => candidate.state.id === (id ?? this.room.active));
  }

  paintTitleBar(): void {
    if (this.win.isDestroyed()) return;
    const { settings, themes } = this.desktop.data;
    const selected = settings.theme === 'adaptive'
      ? (nativeTheme.shouldUseDarkColors ? settings.adaptiveDark : settings.adaptiveLight) : settings.theme;
    const colors = Object.hasOwn(themePalettes, selected)
      ? themePalettes[selected as keyof typeof themePalettes] : themes.find((theme) => theme.id === selected)?.colors ?? themePalettes.midnight;
    this.win.setTitleBarOverlay({ height: 44, color: colors.background, symbolColor: colors.text });
    this.win.setBackgroundColor(colors.background);
    this.shell.setBackgroundColor(colors.background);
  }

  snapshot(scope: 'full' | 'display' = 'full'): Snapshot {
    const data = this.desktop.data;
    const displayLocale = this.desktop.effectiveDisplayLocale;
    const profile = this.profile.key;
    const visibleProfile = this.private ? 'shared' : profile;
    const active = this.active?.state;
    const includes = (panel: Panel) => scope === 'full' || this.panel === panel;
    const home = this.panel === 'browse' && !active?.url && !active?.error;
    const homeData = home || includes('settings');
    const homeConfig = this.homeConfig;
    const bookmarks: Bookmark[] = [];
    const includeBookmarks = includes('bookmarks');
    const homeBookmarks = this.homeWidgetEnabled('bookmarks', homeConfig);
    let bookmarkCount = 0;
    let activeBookmarked = false;
    for (const bookmark of data.bookmarks) {
      if (bookmark.profile !== visibleProfile) continue;
      if (includeBookmarks || (bookmarks.length < 8 && homeBookmarks)) bookmarks.push(bookmark);
      if (bookmark.url === active?.url) activeBookmarked = true;
      ++bookmarkCount;
    }
    return {
      windowVisible: this.win.isVisible() && !this.win.isMinimized(),
      browserFullscreen: this.browserFullscreen,
      downloadCapabilities: { sade: supportsSadeDownloads(), rateLimit: true, restartRecovery: this.desktop.downloads.restartRecoveryAvailable },
      tabs: this.tabs.map((tab) => ({
        ...tab.state, lifecycle: this.lifecycle(tab), protections: this.protections(tab),
        originProtected: this.protectedOrigin(tab), favicon: tab.faviconKey ? this.desktop.memory.icon(tab.faviconKey) : null,
        keepActive: this.desktop.keepActive.state(tab.slotKey, this.desktop.keepActiveCapacity),
        eligibleIdleMs: this.desktop.inactivity.age(tab),
        title: tab.state.title || (tab.state.url ? tab.state.url : this.t('newTab')),
      })),
      activeTabId: this.room.active, splitTabId: this.room.split,
      workspaces: this.private ? [] : data.workspaces.map((workspace) => ({
        id: workspace.id, name: workspace.name, isolated: workspace.isolated, tabCount: workspace.tabs.length,
      })),
      workspaceId: this.workspaceId, private: this.private, primary: this.primary, panel: this.panel,
      helpTopic: this.helpTopic, helpTarget: this.helpTarget, helpNavigation: this.helpNavigation,
      settings: { ...data.settings, ...homeConfig.settings, displayLocale, language: coreLanguage(displayLocale) }, systemDark: nativeTheme.shouldUseDarkColors,
      history: !this.private && includes('history') ? data.history.filter((value) => value.profile === profile).slice(0, 250) : [],
      bookmarks, bookmarkCount, activeBookmarked,
      bookmarkFolders: includeBookmarks ? data.bookmarkFolders.filter((value) => value.profile === visibleProfile).map((value) => value.name) : [],
      bookmarkFolderTree: includeBookmarks ? data.bookmarkFolders.filter((value) => value.profile === visibleProfile) : [],
      downloads: includes('downloads') ? this.desktop.downloads.list(profile, this.private) :
        this.homeWidgetEnabled('downloads', homeConfig) ? this.desktop.downloads.list(profile, false).slice(0, 6).map(record => ({ ...record, path: '' })) : [],
      permissions: !this.private && includes('privacy') ? data.permissions.filter((value) => value.profile === profile) : [],
      permissionPrompt: this.permission?.prompt ?? null,
      extensions: !this.private && includes('extensions') ? data.extensions.filter((value) => value.profile === profile).map((record) => ({ ...record, path: '' })) : [],
      privacy: this.desktop.privacy.status(profile, active?.url ?? ''),
      themes: data.themes, widgets: homeData ? homeConfig.widgets : [], shortcuts: homeData ? homeConfig.shortcuts : [], notes: homeData ? homeConfig.notes : '',
      homeRecentTabs: this.homeWidgetEnabled('recent-tabs', homeConfig) ? this.room.closed.filter(tab => tab.url).slice(0, 6) : [],
      homeHistory: this.homeWidgetEnabled('recent-sites', homeConfig) ? this.recentHomeHistory(profile) : [],
      ai: this.desktop.ai.snapshot(this),
      research: this.desktop.research.snapshot(this),
      researchBraveReady: this.desktop.research.hasBraveKey(this),
      translationPairs: this.private ? [] : this.desktop.offlineTranslation.store.status(),
      languages: { ...this.desktop.languages.cachedSnapshot(displayLocale), displayLocale, suggestedLocale: this.desktop.suggestedLocale },
      reader: includes('reader') ? this.reader : null,
      resources: includes('resources') || this.homeWidgetEnabled('performance', homeConfig) ? this.resources : [],
      resourceSummary: includes('resources') || this.homeWidgetEnabled('performance', homeConfig) ? this.resourceSummary : null,
      dns: this.desktop.dns, gpu: includes('resources') ? this.desktop.gpu : null,
      resourceAlert: data.settings.resourceAlerts && !this.private ? this.resourceAlert : null,
      memory: includes('resources') || includes('settings') || (home && homeConfig.settings.homeShowWidgets) ? this.desktop.memory.summary : null,
      inactivityAvailable: Boolean(this.desktop.canRecyclePage),
      mediaPriority: this.desktop.memory.mediaPriority,
      keepActive: {
        capacity: this.desktop.keepActiveCapacity,
        used: Math.min(this.desktop.keepActiveCapacity, this.desktop.keepActive.ordered.length),
        assignments: this.desktop.keepActive.ordered.flatMap((key, index) => {
          if (!this.canManageSlot(key)) return [];
          const tab = this.tabs.find((entry) => entry.slotKey === key);
          return [{ key, title: tab?.state.title || tab?.state.url || null, effective: index < this.desktop.keepActiveCapacity }];
        }),
      },
      version: app.getVersion(),
      chromiumVersion: process.versions.chrome,
      update: this.private ? { status: 'idle' } : this.desktop.releases.status,
    };
  }

  get homeConfig() { return homeProfile(this.desktop.data, this.profile.key, this.private); }

  get showingHome(): boolean {
    return this.panel === 'browse' && !this.active?.state.url && !this.active?.state.error && !this.active?.pendingUrl;
  }

  homeWidgetEnabled(id: WidgetId, config = this.homeConfig): boolean {
    if (this.private || !this.showingHome || !config.settings.homeShowWidgets || config.settings.minimalHome ||
        this.win.isMinimized() || !this.win.isVisible()) return false;
    if (this.desktop.memory.summary.pressure === 'low' && id === 'performance') return false;
    if (this.desktop.data.settings.memoryMode === 'ultra-light' && ['recent-tabs', 'recent-sites', 'downloads', 'performance'].includes(id)) return false;
    return config.widgets.some(widget => widget.id === id && widget.visible);
  }

  private recentHomeHistory(profile: string): Snapshot['homeHistory'] {
    const history: Snapshot['homeHistory'] = [];
    const hosts = new Set<string>();
    for (const entry of this.desktop.data.history) {
      if (entry.profile !== profile) continue;
      const url = new URL(entry.url);
      if (hosts.has(url.host)) continue;
      hosts.add(url.host);
      history.push(entry);
      if (history.length === 6) break;
    }
    return history;
  }

  notify(): void {
    this.desktop.ai.recheck(this);
    this.desktop.offlineTranslation.recheck(this);
    recheckHubRequest(this);
    if (this.desktop.canRecyclePage || this.desktop.data.settings.sleepBackgroundTabs) this.refreshInactivity();
    if (!this.loaded || this.disposed || this.pendingNotify) return;
    this.pendingNotify = setImmediate(() => {
      this.pendingNotify = undefined;
      if (this.disposed || this.shell.webContents.isDestroyed()) return;
      this.shell.webContents.send(channels.update, this.snapshot('display'));
    });
  }

  async invoke(action: Action): Promise<ActionResult> {
    if (action.type === 'memory:hint' && !action.enabled) {
      this.desktop.memory.cancelHint(this, `${action.source}:${action.id}`);
      return { ok: true };
    }
    if (this.disposed) return this.failure('invalidAction');
    if (action.type === 'ai:run' || action.type === 'ai:cancel' || action.type === 'ai:model') {
      return this.desktop.ai.longAction(this, action);
    }
    if (action.type === 'translate:run' || action.type === 'translate:cancel' || action.type === 'translate:install' ||
        action.type === 'translate:verify' || action.type === 'translate:remove') return this.desktop.offlineTranslation.invoke(this, action);
    if (action.type === 'ai:catalog' || action.type === 'ai:community' || action.type === 'ai:catalogCancel' ||
        action.type === 'ai:hardware' || action.type === 'ai:import' || action.type === 'ai:openFolder' || action.type === 'ai:modelsRefresh') {
      return hubAction(this, action);
    }
    if (this.actionPending) return this.failure('invalidAction');
    if (action.type === 'memory:hint') {
      this.offerHint(action);
      return { ok: true };
    }
    this.actionPending = true;
    try {
      const result = await browserAction(this, action);
      if (this.storageFailure) {
        this.storageFailure = false;
        return this.failure('failedAction');
      }
      return result;
    } catch (error) {
      if (process.env.SAPIFORTIS_TEST_PROFILE) {
        console.error('Sapifortis action failed', action.type, error instanceof Error ? error.name : 'Error');
      }
      return this.failure('failedAction');
    } finally {
      this.actionPending = false;
      this.notify();
    }
  }

  receiveLayout(layout: unknown): void {
    this.layout = parseLayout(layout);
    this.layoutViews();
  }

  setPanel(panel: Panel, { topic = null, target = null }: {
    topic?: HelpTopic | 'unavailable' | null; target?: HelpTarget | null;
  } = {}): void {
    if (panel !== this.panel) this.desktop.memory.cancelHint(this);
    this.panel = panel;
    this.helpTopic = topic;
    this.helpTarget = target;
    if (panel === 'help') this.helpNavigation++;
    if (panel !== 'reader') this.reader = null;
    if (panel !== 'pdf') this.pdf = null;
    if (panel === 'resources') this.setResourceSample(this.desktop.refreshResources());
    else {
      this.resources = [];
      this.resourceSummary = null;
    }
    this.layoutViews();
    this.notify();
  }

  switchWorkspace(id: string): boolean {
    const workspace = this.desktop.data.workspaces.find((entry) => entry.id === id);
    if (!workspace) return false;
    if (id !== this.workspaceId) this.closeDocumentPip();
    this.desktop.memory.cancelHint(this);
    this.dismissPermission();
    this.workspaceId = id;
    if (!this.rooms.has(id)) {
      const profile = this.ephemeral ?? this.desktop.getProfile(workspace.isolated ? `workspace-${id}` : 'shared');
      const saved = this.primary ? workspace.tabs : [];
      const tabs = saved.map((tab) => this.createTab(profile, tab));
      if (!tabs.length) tabs.push(this.createTab(profile));
      const active = tabs.some((tab) => tab.state.id === workspace.activeTabId) ? workspace.activeTabId : tabs[0].state.id;
      const split = this.primary && workspace.splitTabId !== active &&
        tabs.some((tab) => tab.state.id === workspace.splitTabId && tab.state.url) ? workspace.splitTabId : null;
      this.rooms.set(id, { profile, tabs, active, split, closed: [] });
    }
    this.setPanel('browse');
    for (const tab of [this.active, this.tab(this.room.split ?? '-')]) if (tab) this.resume(tab);
    this.remember();
    this.layoutViews();
    this.notify();
    return true;
  }

  removeRoom(id: string): void {
    const room = this.rooms.get(id);
    if (!room) return;
    let slotsChanged = false;
    for (const tab of room.tabs) {
      if (this.desktop.keepActive.release(tab.slotKey)) slotsChanged = true;
      this.release(tab);
    }
    this.rooms.delete(id);
    if (slotsChanged) this.desktop.keepActiveChanged();
  }

  reloadRooms(): void {
    this.desktop.ai.closeWindow(this);
    for (const id of this.rooms.keys()) this.removeRoom(id);
    this.switchWorkspace(this.desktop.data.workspaceId);
  }

  remember(): void {
    if (!this.primary || this.disposed) return;
    const data = this.desktop.data;
    const room = this.room;
    const index = data.workspaces.findIndex((workspace) => workspace.id === this.workspaceId);
    if (index < 0) return;
    const workspace: Workspace = {
      ...data.workspaces[index], tabs: room.tabs.map(saveTab),
      activeTabId: room.active, splitTabId: room.split,
    };
    data.workspaces[index] = workspace;
    data.workspaceId = this.workspaceId;
    this.desktop.scheduleSave();
  }

  addTab(url?: string, select = true, parentId: string | null = null): BrowserTab | undefined {
    if (this.tabs.length >= tabLimit) return;
    const tab = this.createTab(this.profile);
    tab.state.parentId = parentId;
    this.tabs.push(tab);
    if (select) this.select(tab);
    if (url) this.navigateTab(tab, url);
    this.remember();
    this.notify();
    return tab;
  }

  open(url: string): void {
    const target = this.active && !this.active.state.url && !this.active.pendingUrl ? this.active : this.addTab();
    if (target) this.navigateTab(target, url);
  }

  navigate(input: string, id?: string, newTab = false, engine = this.desktop.data.settings.searchEngine): ActionResult {
    const topic = helpAddress(input);
    if (topic !== undefined) {
      this.setPanel('help', { topic });
      return { ok: true };
    }
    const route = internalRoute(input);
    if (route) {
      if (this.private && ['ai', 'ai-models', 'languages'].includes(route)) return this.failure('invalidAction');
      this.setPanel(route);
      return { ok: true };
    }
    let url = address(input, engine);
    if (!url) return this.failure('invalidInput');
    // Hostnames entered without a scheme participate in the same HTTPS-first flow as HTTP links.
    const value = input.trim();
    if (!/^https?:/iu.test(value) && webUrl(`https://${value}`) === url &&
        this.desktop.data.settings.httpsMode !== 'off') url = webUrl(`http://${value}`) ?? url;
    const tab = newTab ? this.addTab() : this.tab(id);
    if (!tab) return this.failure('limited');
    this.setPanel('browse');
    this.navigateTab(tab, url);
    return { ok: true };
  }

  httpsNavigation(tab: BrowserTab, url: string, method: string): Electron.CallbackResponse {
    const settings = this.desktop.data.settings;
    const exceptions = this.private ? [...settings.httpExceptions, ...this.privateHttpExceptions] : settings.httpExceptions;
    const target = preferredHttps(url, settings.httpsMode, exceptions);
    if (!target) return {};
    const canReplay = method === 'GET' || method === 'HEAD';
    if (!canReplay || tab.httpsUpgrade?.target === target) {
      const contents = tab.view?.webContents;
      setImmediate(() => {
        if (this.disposed || !contents || contents.isDestroyed() || tab.view?.webContents !== contents ||
            (tab.pendingUrl && tab.pendingUrl !== url && tab.pendingUrl !== target)) return;
        this.warnHttp(tab, url, method === 'GET', !canReplay);
      });
      return { cancel: true };
    }
    tab.httpsUpgrade = { requested: url, target };
    return { redirectURL: target };
  }

  allowHttp(tab: BrowserTab): boolean {
    const warning = tab.state.httpWarning;
    const settings = this.desktop.data.settings;
    const origin = warning && originOf(warning.url);
    if (!warning?.canAllow || !origin || settings.httpsMode !== 'prefer') return false;
    const exceptions = this.private ? this.privateHttpExceptions : new Set(settings.httpExceptions);
    if (exceptions.size >= 100 && !exceptions.has(origin)) return false;
    exceptions.add(origin);
    if (!this.private) {
      settings.httpExceptions = [...exceptions];
      this.desktop.scheduleSave();
    }
    this.navigateTab(tab, warning.url);
    return true;
  }

  private warnHttp(tab: BrowserTab, url: string, canAllow: boolean, isSubmission = false): void {
    tab.httpsUpgrade = undefined;
    tab.state.httpWarning = { url, canAllow: canAllow && this.desktop.data.settings.httpsMode === 'prefer' };
    this.failPage(tab, url, isSubmission ? 'httpSubmissionBlocked' : 'httpsUnavailable');
  }

  select(tab: BrowserTab): void {
    this.desktop.memory.cancelHint(this);
    if (this.active !== tab) this.dismissPermission();
    const room = this.room;
    if (room.split === tab.state.id) room.split = this.active?.state.url ? room.active : null;
    room.active = tab.state.id;
    this.setPanel('browse');
    this.resume(tab);
    this.remember();
  }

  closeTab(tab: BrowserTab): void {
    const room = this.room;
    const index = room.tabs.indexOf(tab);
    if (index < 0) return;
    room.closed.unshift(saveTab(tab));
    room.closed.length = Math.min(room.closed.length, 20);
    this.release(tab);
    room.tabs.splice(index, 1);
    for (const item of room.tabs) if (item.state.parentId === tab.state.id) item.state.parentId = null;
    if (room.split === tab.state.id) room.split = null;
    if (room.active === tab.state.id) {
      const next = room.tabs[Math.min(index, room.tabs.length - 1)] ?? this.addTab();
      if (next) this.select(next);
    }
    this.remember();
    if (this.desktop.keepActive.release(tab.slotKey)) this.desktop.keepActiveChanged();
    this.layoutViews();
  }

  reopenTab(id?: string): boolean {
    const index = id === undefined ? 0 : this.room.closed.findIndex(tab => tab.id === id);
    if (index < 0 || !this.room.closed[index] || this.tabs.length >= tabLimit) return false;
    const [previous] = this.room.closed.splice(index, 1);
    if (previous.parentId && !this.tab(previous.parentId)) previous.parentId = null;
    const tab = this.createTab(this.profile, previous);
    this.tabs.push(tab);
    this.select(tab);
    return true;
  }

  stepTab(direction: -1 | 1): void {
    const index = this.tabs.indexOf(this.active!);
    const next = this.tabs[(index + this.tabs.length + direction) % this.tabs.length];
    if (next) this.select(next);
  }

  setSplit(tab: BrowserTab | null): boolean {
    if (tab && (tab === this.active || !tab.state.url || !this.active?.state.url)) return false;
    this.room.split = tab?.state.id ?? null;
    if (tab) this.resume(tab);
    this.setPanel('browse');
    this.remember();
    return true;
  }

  discard(tab: BrowserTab): void {
    this.release(tab);
    tab.unloaded = 'discarded';
    tab.state.discarded = Boolean(tab.state.url);
    tab.state.canGoBack = false;
    tab.state.canGoForward = false;
    this.notify();
  }

  home(tab: BrowserTab): void {
    this.release(tab);
    tab.faviconKey = undefined;
    tab.state = { ...newState(tab.state.id), pinned: tab.state.pinned,
      group: tab.state.group, parentId: tab.state.parentId, protected: tab.state.protected, audioMuted: tab.state.audioMuted };
    tab.unloaded = 'home';
    this.setSplit(null);
    if (this.desktop.keepActive.release(tab.slotKey)) this.desktop.keepActiveChanged();
  }

  back(tab: BrowserTab): void { if (!tab.inactivityClose) tab.view?.webContents.navigationHistory.goBack(); }
  forward(tab: BrowserTab): void { if (!tab.inactivityClose) tab.view?.webContents.navigationHistory.goForward(); }

  reload(tab: BrowserTab): void {
    if (tab.inactivityClose || tab.state.error || !tab.view) {
      if (tab.state.url) this.navigateTab(tab, tab.state.url, !tab.view);
    } else tab.view.webContents.reload();
  }

  find(query: string, next = true): void {
    const page = this.active?.view?.webContents;
    if (page) {
      if (query) page.findInPage(query, { forward: next, findNext: query !== this.findQuery });
      else page.stopFindInPage('clearSelection');
    }
    this.findQuery = query;
  }

  zoom(tab: BrowserTab, delta: -1 | 0 | 1): void {
    const page = tab.view?.webContents;
    if (!page) return;
    tab.state.zoom = delta === 0 ? 1 : Math.round(Math.min(2.5, Math.max(0.5, tab.state.zoom + delta * 0.1)) * 100) / 100;
    page.setZoomFactor(tab.state.zoom);
  }

  protectedOrigin(tab: BrowserTab): boolean {
    const origin = originOf(tab.state.url);
    if (!origin) return false;
    return tab.profile.private ? tab.profile.ephemeralExemptions.has(origin) :
      this.desktop.data.memoryExemptions[tab.profile.key]?.includes(origin) ?? false;
  }

  canDiscard(tab: BrowserTab, contents: WebContents): boolean {
    return !this.disposed && this.tabs.includes(tab) && tab.view?.webContents === contents &&
      !tab.inactivityClose && this.desktop.keepActive.state(tab.slotKey, this.desktop.keepActiveCapacity) !== 'effective' &&
      !contents.isDestroyed() && !contents.isLoading() && !this.protections(tab, true).some((reason) => reason !== 'unknown');
  }

  canManageSlot(key: string): boolean {
    return this.private ? key.startsWith(`private/${this.slotNamespace}/`) : !key.startsWith('private/');
  }

  refreshInactivity(): void {
    if (this.disposed) return;
    if (!this.desktop.canRecyclePage) {
      for (const room of this.rooms.values()) for (const tab of room.tabs) {
        if (!this.desktop.data.settings.sleepBackgroundTabs) {
          this.desktop.inactivity.remove(tab);
          if (tab.sleep) void this.wakeSleeping(tab);
          continue;
        }
        const probe = () => {
          const contents = tab.view?.webContents;
          return contents && !tab.sleep && this.canSleep(tab, contents)
            ? { contents, generation: tab.navigationVersion } : undefined;
        };
        this.desktop.inactivity.observe(tab, probe, () => {
          const eligible = probe();
          if (eligible) this.beginSleep(tab, eligible.contents);
        });
      }
      return;
    }
    for (const room of this.rooms.values()) for (const tab of room.tabs) {
      const probe = () => {
        const contents = tab.view?.webContents;
        if (!contents || contents.isDestroyed() || !room.tabs.includes(tab) || tab.inactivityClose ||
            tab.inactivityVeto === tab.navigationVersion || tab.state.error || !tab.state.url ||
            this.isPageVisible(tab) || this.desktop.keepActive.state(tab.slotKey, this.desktop.keepActiveCapacity) === 'effective' ||
            tab.state.loading || tab.pendingUrl || contents.isLoading() || this.permission?.tab === tab ||
            tab.playingMedia || tab.mediaGranted || tab.htmlFullscreen || this.documentPip?.tab === tab || tab.state.audible || contents.isBeingCaptured() ||
            contents.isCurrentlyAudible() || this.desktop.downloads.isDownloading(contents) ||
            !this.desktop.canRecyclePage?.(contents)) return;
        return { contents, generation: tab.navigationVersion };
      };
      this.desktop.inactivity.observe(tab, probe, () => {
        const eligible = probe();
        if (eligible) this.inactivate(tab, eligible.contents);
      });
    }
  }

  private isPageVisible(tab: BrowserTab): boolean {
    return Boolean(tab.view && this.attached.has(tab.view) && this.win.isVisible() && !this.win.isMinimized());
  }

  setTabMuted(tab: BrowserTab, muted: boolean): void {
    tab.state.audioMuted = muted;
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed()) contents.setAudioMuted(muted);
    const pip = this.documentPip;
    if (pip?.tab === tab && !pip.contents.isDestroyed()) pip.contents.setAudioMuted(muted);
    this.notify();
  }

  private closeDocumentPip(tab?: BrowserTab): void {
    const pip = this.documentPip;
    if (!pip || (tab && pip.tab !== tab)) return;
    if (!pip.window.isDestroyed()) pip.window.destroy();
  }

  private pagePresentationInScope(tab: BrowserTab): boolean {
    return !this.disposed && !this.win.isDestroyed() && this.panel === 'browse' && !this.permission && !tab.pendingUrl &&
      !tab.state.error && tab === this.active && this.isPageVisible(tab);
  }

  allowHtmlFullscreen(tab: BrowserTab): boolean {
    // Chromium supplies the user-activation and iframe policy checks before requesting this permission.
    return this.pagePresentationInScope(tab) && this.win.isFocused();
  }

  private leaveHtmlFullscreen(exitDocument: boolean): void {
    const current = this.fullscreenPage;
    if (!current) return;
    this.fullscreenPage = undefined;
    const { tab, restoreWindow } = current;
    tab.htmlFullscreen = false;
    this.desktop.updateMediaPriority(tab, Boolean(tab.playingMedia || tab.state.audible));
    const contents = tab.view?.webContents;
    if (exitDocument && contents && !contents.isDestroyed()) {
      // Exit the old document's fullscreen element without running code in the site's JavaScript world.
      void contents.executeJavaScriptInIsolatedWorld(1001, [{ code: 'if (document.fullscreenElement) document.exitFullscreen()' }], false)
        .catch(() => undefined);
    }
    if (restoreWindow && !this.browserFullscreen && !this.win.isDestroyed() && this.win.isFullScreen()) this.win.setFullScreen(false);
    this.notify();
  }

  private canSleep(tab: BrowserTab, contents: WebContents): boolean {
    return !this.disposed && this.desktop.data.settings.sleepBackgroundTabs && tab.view?.webContents === contents &&
      !contents.isDestroyed() && !tab.state.error && Boolean(tab.state.url) && !this.isPageVisible(tab) &&
      tab.sleepVeto !== tab.navigationVersion && !contents.isLoading() && !tab.htmlFullscreen &&
      !this.protections(tab, true).some(reason => reason !== 'unknown');
  }

  private beginSleep(tab: BrowserTab, contents: WebContents): void {
    const generation = tab.navigationVersion;
    const sleep: SleepingPage = { contents, attached: false, confirmed: false, wakeRequested: false, freeze: Promise.resolve(false) };
    tab.sleep = sleep;
    sleep.freeze = (async () => {
      const editing = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code: protectedEditor }]);
      if (tab.sleep !== sleep || generation !== tab.navigationVersion || contents.isDestroyed()) return false;
      if (editing !== false) {
        tab.sleepFormProtected = true;
        return false;
      }
      if (sleep.wakeRequested || !this.canSleep(tab, contents) || contents.debugger.isAttached()) return false;
      contents.debugger.attach('1.3');
      sleep.attached = true;
      await contents.debugger.sendCommand('Page.setWebLifecycleState', { state: 'frozen' });
      sleep.confirmed = true;
      return true;
    })().catch(() => false);
    void sleep.freeze.then((confirmed) => {
      if (tab.sleep !== sleep) return;
      if (!confirmed) {
        if (generation === tab.navigationVersion && !sleep.wakeRequested) tab.sleepVeto = generation;
        this.finishSleep(tab, sleep);
      } else if (sleep.wakeRequested || !this.canSleep(tab, contents)) void this.wakeSleeping(tab);
      else this.notify();
    });
  }

  private finishSleep(tab: BrowserTab, sleep: SleepingPage): void {
    if (tab.sleep !== sleep) return;
    tab.sleep = undefined;
    if (sleep.attached && !sleep.contents.isDestroyed() && sleep.contents.debugger.isAttached()) {
      try { sleep.contents.debugger.detach(); } catch { /* The renderer may have closed. */ }
    }
    this.layoutViews();
    this.notify();
  }

  private wakeSleeping(tab: BrowserTab): Promise<boolean> {
    const sleep = tab.sleep;
    if (!sleep) return Promise.resolve(true);
    sleep.wakeRequested = true;
    sleep.waking ??= (async () => {
      const frozen = await sleep.freeze;
      if (sleep.contents.isDestroyed() || tab.view?.webContents !== sleep.contents) return false;
      if (tab.sleep !== sleep) return true;
      if (frozen) {
        try { await sleep.contents.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' }); }
        catch {
          if (sleep.contents.debugger.isAttached()) {
            sleep.waking = undefined;
            return false;
          }
          // Reattaching the view also restores Chromium's visible-page lifecycle.
        }
      }
      this.finishSleep(tab, sleep);
      return true;
    })();
    return sleep.waking;
  }

  private inactivate(tab: BrowserTab, contents: WebContents): void {
    tab.inactivityClose = contents;
    const finish = (destroyed: boolean) => {
      contents.removeListener('destroyed', onDestroyed);
      if (!destroyed) contents.removeListener('will-prevent-unload', onVeto);
      if (tab.inactivityClose !== contents) return;
      const reopen = (tab === this.active || tab === this.tab(this.split ?? '-')) ? tab.openAfterClose : undefined;
      tab.inactivityClose = undefined;
      tab.openAfterClose = undefined;
      tab.restoring = false;
      tab.state.loading = false;
      if (destroyed) {
        this.release(tab, true);
        tab.unloaded = 'inactive';
        tab.state.discarded = true;
        tab.state.canGoBack = false;
        tab.state.canGoForward = false;
      } else tab.inactivityVeto = tab.navigationVersion;
      if (reopen?.url) this.navigateTab(tab, reopen.url, destroyed);
      else if (reopen && destroyed) this.resume(tab);
      this.layoutViews();
      this.notify();
    };
    const onDestroyed = () => finish(true);
    const onVeto = () => finish(false);
    contents.once('destroyed', onDestroyed);
    contents.once('will-prevent-unload', onVeto);
    try { contents.close({ waitForBeforeUnload: true }); }
    catch { finish(contents.isDestroyed()); }
  }

  private lifecycle(tab: BrowserTab): TabLifecycle {
    if (!tab.view) return tab.unloaded;
    if (tab.state.error) return 'failed';
    if (tab.sleep?.confirmed) return 'sleeping';
    if (tab.restoring) return 'restoring';
    return this.isPageVisible(tab) ? 'visible' : 'hidden';
  }

  private protections(tab: BrowserTab, checkCapture = false): TabProtection[] {
    const reasons: TabProtection[] = [];
    if (tab === this.active) reasons.push('active');
    if (tab.state.id === this.split) reasons.push('split');
    if (tab.state.pinned) reasons.push('pinned');
    if (tab.state.protected) reasons.push('tab');
    if (this.protectedOrigin(tab)) reasons.push('origin');
    if (tab.state.loading || tab.pendingUrl || this.permission?.tab === tab) reasons.push('loading');
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed()) return reasons;
    if (tab.playingMedia || tab.mediaGranted || this.documentPip?.tab === tab || tab.state.audible ||
        (checkCapture && (contents.isBeingCaptured() || contents.isCurrentlyAudible()))) reasons.push('media');
    if (this.desktop.downloads.isDownloading(contents)) reasons.push('download');
    if (tab.sleepFormProtected) reasons.push('form');
    // Electron has no complete clean-state signal for arbitrary web documents.
    reasons.push('unknown');
    return reasons;
  }

  setResourceSample(resources: ProcessSummary[]): void {
    if (this.win.isDestroyed() || (this.panel !== 'resources' && !this.homeWidgetEnabled('performance'))) return;
    const byPid = new Set(resources.map((resource) => resource.pid));
    const shared = this.desktop.sharedPageProcesses();
    this.resources = resources;
    this.resourceSummary = {
      sampledAt: Date.now(),
      totalWorkingSetKiB: resources.length && byPid.size === resources.length && resources.every((process) => process.memoryKiB !== null)
        ? resources.reduce((total, process) => total + (process.memoryKiB ?? 0), 0) : null,
      tabs: this.tabs.map((tab) => {
        const contents = tab.view?.webContents;
        const pid = contents && !contents.isDestroyed() ? contents.getOSProcessId() : 0;
        return { id: tab.state.id, lifecycle: this.lifecycle(tab), pid: byPid.has(pid) ? pid : null,
          shared: shared.has(pid), protections: this.protections(tab, true) };
      }),
    };
    this.notify();
  }

  setResourceAlert(alert: Snapshot['resourceAlert']): void {
    if (this.resourceAlert?.kind === alert?.kind && this.resourceAlert?.tabIds.join() === alert?.tabIds.join()) return;
    this.resourceAlert = alert;
    this.notify();
  }

  private offerHint(action: Extract<Action, { type: 'memory:hint' }>): void {
    if (!this.desktop.memory.canHint() || this.private) return;
    const profile = this.profile;
    const target = () => {
      if (this.disposed || !this.win.isFocused() || this.profile !== profile) return null;
      if (action.source === 'shortcut' && this.panel === 'browse' && this.active && !this.active.state.url && !this.active.pendingUrl) {
        return this.homeConfig.shortcuts.find((entry) => entry.id === action.id)?.url;
      }
      if (action.source === 'bookmark' && this.panel === 'bookmarks' && this.desktop.data.settings.memoryMode !== 'balanced') {
        return this.desktop.data.bookmarks.find((entry) => entry.profile === profile.key && entry.id === action.id)?.url;
      }
      return null;
    };
    const origin = originOf(target() ?? '');
    if (!origin) return;
    this.desktop.memory.offerHint({
      owner: this, key: `${action.source}:${action.id}`, profile: profile.key, session: profile.session, origin,
      stillCurrent: () => originOf(target() ?? '') === origin,
    });
  }

  permissionAllowed(tab: BrowserTab, permission: string, origin: string): boolean {
    if (!this.sensitive(permission) || tab !== this.active || this.panel !== 'browse' ||
      origin !== originOf(tab.state.url) || !this.secureOrigin(origin)) return false;
    const once = this.once.get(tab.state.id);
    const allowed = once?.has(`${origin}|${permission}`) || (!this.private && this.desktop.data.permissions.some((rule) => (
      rule.profile === tab.profile.key && rule.permission === permission && rule.origin === origin && rule.decision === 'allow'
    )));
    if (allowed && permission === 'media') tab.mediaGranted = true;
    return allowed;
  }

  requestPermission(tab: BrowserTab, permission: string, origin: string, mediaTypes: string[] | undefined,
      callback: (allow: boolean) => void): void {
    if (!this.sensitive(permission) || tab !== this.active || this.panel !== 'browse' || this.permission ||
      originOf(tab.state.url) !== origin || !this.secureOrigin(origin) || !this.win.isFocused()) {
      callback(false);
      return;
    }
    if (this.permissionAllowed(tab, permission, origin)) {
      callback(true);
      return;
    }
    const rules = this.desktop.data.permissions;
    if (!this.private && rules.some((rule) =>
      rule.profile === tab.profile.key && rule.origin === origin && rule.permission === permission && rule.decision === 'deny')) {
      callback(false);
      return;
    }
    const details = (mediaTypes ?? []).map((type) => type === 'video' ? this.t('permissionCamera') : this.t('permissionMicrophone')).join(', ');
    const prompt = { id: randomUUID(), origin, permission, details };
    const timer = setTimeout(() => this.dismissPermission(), 40_000);
    this.permission = { prompt, tab, timer, callback };
    this.layoutViews();
    this.notify();
  }

  resolvePermission(id: string, decision: 'once' | 'allow' | 'deny' | 'deny-always'): boolean {
    const pending = this.permission;
    if (!pending || id !== pending.prompt.id) return false;
    const { prompt, tab } = pending;
    if (tab !== this.active || prompt.origin !== originOf(tab.state.url)) {
      this.dismissPermission();
      return false;
    }
    if (decision === 'once' || (this.private && decision === 'allow')) {
      const once = this.once.get(tab.state.id) ?? new Set<string>();
      once.add(`${prompt.origin}|${prompt.permission}`);
      this.once.set(tab.state.id, once);
    } else if (!this.private && (decision === 'allow' || decision === 'deny-always')) {
      this.revokePermission(prompt.origin, prompt.permission);
      this.desktop.data.permissions.push({
        origin: prompt.origin, permission: prompt.permission, profile: tab.profile.key,
        decision: decision === 'allow' ? 'allow' : 'deny',
      });
      this.desktop.scheduleSave();
    }
    const allowed = decision === 'once' || decision === 'allow';
    if (allowed && prompt.permission === 'media') tab.mediaGranted = true;
    this.dismissPermission(allowed);
    return true;
  }

  revokePermission(origin: string, permission: SensitivePermission): void {
    const data = this.desktop.data;
    data.permissions = data.permissions.filter((rule) =>
      rule.profile !== this.profile.key || rule.origin !== origin || rule.permission !== permission);
    for (const once of this.once.values()) once.delete(`${origin}|${permission}`);
    this.desktop.scheduleSave();
  }

  private sensitive(permission: string): permission is SensitivePermission {
    return permission === 'media' || permission === 'notifications' || permission === 'geolocation';
  }

  private secureOrigin(origin: string): boolean {
    const url = new URL(origin);
    return url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  }

  private dismissPermission(allow = false): void {
    if (!this.permission) return;
    const { timer, callback } = this.permission;
    this.permission = undefined;
    clearTimeout(timer);
    callback(allow);
    this.layoutViews();
    this.notify();
  }

  private createTab(profile: Profile, saved?: SavedTab): BrowserTab {
    const url = webUrl(saved?.url ?? '') ?? '';
    const state = { ...newState(undefined, url), ...saved, url };
    return {
      state, profile, view: null, slotKey: this.primary ? savedSlotKey(this.workspaceId, state.id) :
        `${this.private ? 'private' : 'live'}/${this.slotNamespace}/${state.id}`,
      pendingUrl: '', lastGesture: 0, playingMedia: 0, mediaGranted: false, htmlFullscreen: false,
      unloaded: url ? 'lazy' : 'home', restoring: false, navigationVersion: 0,
    };
  }

  private resume(tab: BrowserTab): void {
    if (tab.sleep) void this.wakeSleeping(tab);
    if (tab.inactivityClose) {
      tab.openAfterClose ??= {};
      tab.restoring = true;
      tab.state.loading = true;
      return;
    }
    if (tab.state.discarded && tab.state.url && !tab.view) this.navigateTab(tab, tab.state.url, true);
  }

  private navigateTab(tab: BrowserTab, url: string, restoring = false): void {
    if (!webUrl(url)) return;
    if (tab.sleep) {
      const view = tab.view;
      const generation = tab.navigationVersion;
      void this.wakeSleeping(tab).then((awake) => {
        if (awake && !this.disposed && tab.view === view && tab.navigationVersion === generation) this.navigateTab(tab, url, restoring);
      });
      return;
    }
    if (tab.inactivityClose) {
      tab.openAfterClose = { url };
      tab.restoring = true;
      tab.state.loading = true;
      this.notify();
      return;
    }
    this.desktop.memory.cancelHint(this);
    tab.httpsUpgrade = undefined;
    tab.state.httpWarning = undefined;
    const view = tab.view ?? this.createPage(tab);
    const version = ++tab.navigationVersion;
    tab.faviconRequest?.abort();
    tab.restoring = restoring;
    tab.lastGesture = 0;
    tab.pendingUrl = url;
    tab.state.loading = true;
    tab.state.error = null;
    tab.state.discarded = false;
    this.layoutViews();
    this.notify();
    void tab.profile.ready.then(async () => {
      if (tab.view !== view || version !== tab.navigationVersion || tab.pendingUrl !== url || view.webContents.isDestroyed()) return;
      await view.webContents.loadURL(url);
    }).catch((error: unknown) => {
      if (tab.view !== view || version !== tab.navigationVersion || tab.pendingUrl !== url || tab.state.error ||
          (error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED')) return;
      this.failPage(tab, url, 'pageFailed');
    });
  }

  private commitPage(tab: BrowserTab, url: string, record = true): void {
    const previous = tab.state.url;
    tab.pendingUrl = '';
    if (!webUrl(url)) return;
    tab.httpsUpgrade = undefined;
    tab.state.httpWarning = undefined;
    tab.state.url = url;
    if (previous !== url) {
      tab.state.error = null;
      tab.state.title = cleanTitle(tab.view?.webContents.getTitle() ?? '');
      if (originOf(previous) !== originOf(url)) tab.faviconKey = undefined;
    }
    this.syncNavigation(tab);
    if (record) this.desktop.recordVisit(tab);
    if (this.tabs.includes(tab)) this.remember();
    this.layoutViews();
    this.notify();
  }

  private syncNavigation(tab: BrowserTab): void {
    if (!tab.view || tab.view.webContents.isDestroyed()) return;
    const history = tab.view.webContents.navigationHistory;
    tab.state.canGoBack = history.canGoBack();
    tab.state.canGoForward = history.canGoForward();
  }

  private failPage(tab: BrowserTab, url: string, message: MessageKey): void {
    tab.pendingUrl = '';
    tab.restoring = false;
    tab.state.loading = false;
    if (webUrl(url)) tab.state.url = url;
    tab.state.title = '';
    tab.faviconKey = undefined;
    tab.state.error = this.t(message);
    this.syncNavigation(tab);
    if (this.tabs.includes(tab)) this.remember();
    this.layoutViews();
    this.notify();
  }

  private createPage(tab: BrowserTab): WebContentsView {
    const view = new WebContentsView({ webPreferences: {
      ...securePreferences,
      ...(nativeDocumentPictureInPicture ? { disableBlinkFeatures: '' } : {}),
      session: tab.profile.session,
      navigateOnDragDrop: false,
      plugins: false,
      autoplayPolicy: 'document-user-activation-required',
      disableHtmlFullscreenWindowResize: true,
    } });
    tab.view = view;
    const contents = view.webContents;
    if (tab.state.audioMuted) contents.setAudioMuted(true);
    tab.contentsId = contents.id;
    const current = () => tab.view === view && !contents.isDestroyed();
    this.desktop.pages.set(contents.id, { window: this, tab, profile: tab.profile });
    contents.on('will-frame-navigate', (event) => {
      if (!(event.isMainFrame ? webUrl(event.url) : subframeAllowed(event.url))) event.preventDefault();
    });
    contents.on('will-redirect', (event) => {
      if (!(event.isMainFrame ? webUrl(event.url) : subframeAllowed(event.url))) event.preventDefault();
    });
    contents.on('will-navigate', (event) => {
      if (!webUrl(event.url)) event.preventDefault();
    });
    contents.setWindowOpenHandler((details) => {
      if (String(details.disposition) === 'new-picture-in-picture') {
        const source = originOf(tab.state.url);
        const currentOpener = () => current() && this.pagePresentationInScope(tab) && this.win.isFocused() &&
          tab.state.url === contents.mainFrame.url;
        if (!nativeDocumentPictureInPicture || !source || details.postBody || !currentOpener()) return { action: 'deny' };
        return { action: 'allow', createWindow: options => {
          const child = (options as typeof options & { webContents?: WebContents }).webContents;
          if (!child || child === contents || child.isDestroyed() || child.session !== tab.profile.session || !currentOpener()) {
            throw new Error('Invalid Document Picture-in-Picture child.');
          }
          const window = hostDocumentPictureInPicture(this.win, child, source, options, closed => {
            if (this.documentPip?.window === closed) this.documentPip = undefined;
            this.notify();
          });
          this.documentPip = { tab, window, contents: child };
          if (tab.state.audioMuted) child.setAudioMuted(true);
          this.desktop.inactivity.remove(tab);
          this.notify();
          return child;
        } };
      }
      const target = webUrl(details.url);
      const needsClick = Date.now() - tab.lastGesture <= 650 && tab === this.active && !tab.pendingUrl &&
        tab.state.url === contents.mainFrame.url && this.win.isFocused();
      if (target && needsClick && !details.postBody && ['foreground-tab', 'background-tab', 'new-window'].includes(details.disposition)) {
        tab.lastGesture = 0;
        setImmediate(() => {
          if (!this.disposed && this.tabs.includes(tab)) this.addTab(target, details.disposition !== 'background-tab', tab.state.id);
        });
      }
      return { action: 'deny' };
    });
    contents.on('before-mouse-event', (_event, input) => {
      if (input.type === 'mouseDown' && (input.button === 'left' || input.button === 'middle')) tab.lastGesture = Date.now();
    });
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Enter') tab.lastGesture = Date.now();
      this.key(event, input, tab);
    });
    contents.on('did-start-navigation', ({ url, isSameDocument, isMainFrame }) => {
      if (!current() || !isMainFrame || isSameDocument || !webUrl(url)) return;
      if (this.fullscreenPage?.tab === tab) this.leaveHtmlFullscreen(true);
      this.desktop.inactivity.remove(tab);
      tab.lastGesture = 0;
      tab.faviconRequest?.abort();
      if (tab === this.permission?.tab) this.dismissPermission();
      this.once.delete(tab.state.id);
      tab.sleepFormProtected = false;
      if (tab.httpsUpgrade && url !== tab.httpsUpgrade.requested && url !== tab.httpsUpgrade.target) tab.httpsUpgrade = undefined;
      tab.state.httpWarning = undefined;
      tab.pendingUrl = url;
      tab.state.loading = true;
      tab.state.error = null;
      this.layoutViews();
      this.notify();
    });
    contents.on('did-redirect-navigation', ({ url, isSameDocument, isMainFrame }) => {
      if (current() && isMainFrame && !isSameDocument && webUrl(url)) {
        tab.pendingUrl = url;
        this.layoutViews();
      }
    });
    contents.on('did-navigate', (_event, url) => {
      if (!current()) return;
      tab.mediaGranted = false;
      tab.htmlFullscreen = false;
      ++tab.navigationVersion;
      this.commitPage(tab, url);
    });
    contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
      if (current() && mainFrame) {
        ++tab.navigationVersion;
        this.commitPage(tab, url, false);
      }
    });
    contents.on('did-start-loading', () => {
      if (current()) { tab.state.loading = true; this.notify(); }
    });
    contents.on('did-stop-loading', () => {
      if (!current() || contents.isLoading()) return;
      tab.pendingUrl = '';
      tab.restoring = false;
      tab.state.loading = false;
      this.syncNavigation(tab);
      this.layoutViews();
      this.notify();
    });
    contents.on('did-fail-load', (_event, code, _description, url, mainFrame) => {
      if (!current() || !mainFrame || code === -3 || tab.state.httpWarning || (tab.pendingUrl && url !== tab.pendingUrl && url !== tab.httpsUpgrade?.target)) return;
      const upgrade = tab.httpsUpgrade;
      if (upgrade?.target === url && !(code <= -200 && code >= -299) && code !== -106 && code !== -20) {
        this.warnHttp(tab, upgrade.requested, true);
        return;
      }
      tab.httpsUpgrade = undefined;
      this.failPage(tab, url, code <= -200 && code >= -299 ? 'tlsFailed' : code === -106 ? 'offline' : 'pageFailed');
    });
    contents.on('page-title-updated', (_event, title) => {
      if (!current() || !tab.state.url || tab.state.error) return;
      tab.state.title = cleanTitle(title);
      const item = this.desktop.data.history.find((entry) => entry.id === tab.visitId && entry.url === tab.state.url);
      if (item) {
        item.title = tab.state.title || tab.state.url;
        this.desktop.scheduleSave();
      }
      if (this.tabs.includes(tab)) this.remember();
      this.notify();
    });
    contents.on('page-favicon-updated', (_event, urls) => { if (current()) this.updateFavicon(tab, urls); });
    const mediaChanged = () => {
      this.desktop.updateMediaPriority(tab, Boolean(tab.playingMedia || tab.htmlFullscreen || tab.state.audible));
      this.notify();
    };
    contents.on('audio-state-changed', ({ audible }) => {
      if (current()) { tab.state.audible = audible; mediaChanged(); }
    });
    contents.on('media-started-playing', () => {
      if (current()) { ++tab.playingMedia; mediaChanged(); }
    });
    contents.on('media-paused', () => {
      if (current()) { tab.playingMedia = Math.max(0, tab.playingMedia - 1); mediaChanged(); }
    });
    contents.on('enter-html-full-screen', () => {
      if (!current() || !this.pagePresentationInScope(tab)) return;
      this.fullscreenPage = { tab, restoreWindow: !this.win.isFullScreen() };
      tab.htmlFullscreen = true;
      if (this.fullscreenPage.restoreWindow) this.win.setFullScreen(true);
      this.layoutViews();
      mediaChanged();
    });
    contents.on('leave-html-full-screen', () => {
      if (!current() || this.fullscreenPage?.tab !== tab) return;
      this.leaveHtmlFullscreen(false);
      this.layoutViews();
    });
    contents.on('render-process-gone', () => {
      if (!current()) return;
      this.release(tab);
      tab.unloaded = 'crashed';
      tab.state.error = this.t('crashed');
      tab.state.loading = false;
      this.layoutViews();
      this.notify();
    });
    contents.on('context-menu', (_event, parameters) => { if (current()) this.contextMenu(tab, parameters); });
    return view;
  }

  private updateFavicon(tab: BrowserTab, urls: string[]): void {
    const origin = originOf(tab.state.url);
    if (!origin || tab.pendingUrl || tab.state.error) return;
    tab.faviconRequest?.abort();
    const candidate = urls.slice(0, 10).find((url) => originOf(url) === origin);
    if (!candidate) return;
    const request = new AbortController();
    const view = tab.view;
    const version = tab.navigationVersion;
    tab.faviconRequest = request;
    void this.desktop.memory.loadIcon(tab.profile.key, candidate, tab.profile.session, request.signal).then((key) => {
      if (!request.signal.aborted && tab.view === view && tab.navigationVersion === version && key) {
        tab.faviconKey = key;
        this.notify();
      }
    }).finally(() => {
      if (tab.faviconRequest === request) tab.faviconRequest = undefined;
    });
  }

  private contextMenu(tab: BrowserTab, parameters: Electron.ContextMenuParams): void {
    const options: MenuItemConstructorOptions[] = [
      { label: this.t('contextBack'), enabled: tab.state.canGoBack, click: () => this.back(tab) },
      { label: this.t('contextForward'), enabled: tab.state.canGoForward, click: () => this.forward(tab) },
      { label: this.t('contextReload'), click: () => this.reload(tab) },
    ];
    const link = webUrl(parameters.linkURL);
    if (link) options.push(
      { type: 'separator' },
      { label: this.t('contextOpen'), click: () => this.addTab(link, true, tab.state.id) },
      { label: this.t('contextLink'), click: () => clipboard.writeText(link) },
    );
    const recovery = this.desktop.downloads.canSaveRecoverably(link);
    if (recovery && !this.private && this.desktop.data.settings.downloadEngine === 'legacy') {
      const workspace = this.workspaceId;
      const version = tab.navigationVersion;
      const current = () => !this.disposed && !this.win.isDestroyed() && workspace === this.workspaceId && tab === this.active &&
        version === tab.navigationVersion;
      options.push({ label: this.t('contextRecoverableDownload'), click: () => {
        if (!current()) return;
        const settings = this.desktop.data.settings;
        void this.desktop.downloads.saveRecoverably(recovery, tab.profile.key, this.win, settings,
          current, this.t('contextRecoverableDownload')).then(result => {
          if (result && current()) this.setPanel('downloads');
        }).catch(() => { if (current()) void dialog.showMessageBox(this.win, {
          type: 'info', message: this.t('recoveryDownloadUnavailable'),
        }); });
      } });
    }
    const contents = tab.view?.webContents;
    if (contents && (parameters.isEditable || parameters.selectionText)) options.push(
      { type: 'separator' },
      { label: this.t('contextCut'), enabled: parameters.editFlags.canCut, click: () => contents.cut() },
      { label: this.t('contextCopy'), enabled: parameters.editFlags.canCopy, click: () => contents.copy() },
      { label: this.t('contextPaste'), enabled: parameters.editFlags.canPaste, click: () => contents.paste() },
    );
    if (!this.private && this.active === tab && !parameters.isEditable && parameters.selectionText.trim()) {
      const selection = parameters.selectionText.slice(0, aiLimits.promptChars - 160);
      const { workspaceId } = this;
      const { navigationVersion } = tab;
      const tasks = { assistant: 'aiExplainSelection', writing: 'aiRewriteSelection', translation: 'aiTranslateSelection' } as const;
      const canOffer = (task: AiSelectionTask) => {
        const ai = this.desktop.ai.snapshot(this);
        return ai?.allowed && ai.runtimeAvailable && ai.components[task] && modelReady(ai, task, 'auto');
      };
      const items = (Object.keys(tasks) as AiSelectionTask[]).filter(canOffer).map(task => ({
        label: this.t(tasks[task]), click: () => {
          if (this.disposed || this.panel !== 'browse' || this.workspaceId !== workspaceId || this.active !== tab ||
              tab.navigationVersion !== navigationVersion || !canOffer(task) || this.shell.webContents.isDestroyed()) return;
          const event: AiSelection = { task, text: selection, workspaceId, tabId: tab.state.id };
          this.shell.webContents.focus();
          this.shell.webContents.send(channels.aiSelection, event);
        },
      }));
      if (items.length) options.push({ type: 'separator' }, ...items);
    }
    Menu.buildFromTemplate(options).popup({ window: this.win });
  }

  private key(event: Event, input: Input, from?: BrowserTab): void {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    const key = input.key.toLowerCase();
    if (key === 'f11' && !input.control && !input.alt && !input.meta && !input.shift) {
      if (from && !this.isPageVisible(from)) return;
      event.preventDefault();
      this.browserFullscreen = !this.browserFullscreen;
      this.leaveHtmlFullscreen(true);
      if (this.win.isFullScreen() !== this.browserFullscreen) this.win.setFullScreen(this.browserFullscreen);
      this.layoutViews();
      this.notify();
      return;
    }
    const tab = from ?? this.active;
    let action: Action | undefined;
    let focus: FocusTarget | undefined;
    if (input.control && !input.alt && !input.meta) {
      if (!input.shift && key === 'l') focus = 'omnibox';
      else if (!input.shift && key === 'f' && tab?.view) focus = 'find';
      else if (!input.shift && key === 't') action = { type: 'tabs:new' };
      else if (input.shift && key === 't') action = { type: 'tabs:reopen' };
      else if (!input.shift && key === 'w' && tab) action = { type: 'tabs:close', id: tab.state.id };
      else if (!input.shift && key === 'n') action = { type: 'window:new' };
      else if (input.shift && key === 'n') action = { type: 'window:private' };
      else if (key === 'tab') { event.preventDefault(); this.stepTab(input.shift ? -1 : 1); }
      else if (!input.shift && key === 'r') action = { type: 'reload', id: tab?.state.id };
      else if (!input.shift && key === 'h') action = { type: 'panel', panel: 'history' };
      else if (!input.shift && key === 'j') action = { type: 'panel', panel: 'downloads' };
      else if (!input.shift && key === 'd') action = { type: 'bookmark:toggle', id: tab?.state.id };
      else if (['=', '+', '-', '0'].includes(key)) action = { type: 'zoom', delta: key === '0' ? 0 : key === '-' ? -1 : 1 };
    } else if (input.alt && !input.control && !input.shift && (key === 'arrowleft' || key === 'arrowright')) {
      action = { type: key === 'arrowleft' ? 'back' : 'forward', id: tab?.state.id };
    }
    if (focus && this.loaded) {
      event.preventDefault();
      if (this.fullscreenPage) {
        this.leaveHtmlFullscreen(true);
        this.layoutViews();
      }
      this.shell.webContents.focus();
      this.shell.webContents.send(channels.focus, focus);
    } else if (action) {
      event.preventDefault();
      void this.invoke(action);
    }
  }

  private layoutViews(): void {
    if (this.disposed || this.win.isDestroyed()) return;
    if (this.fullscreenPage && !this.pagePresentationInScope(this.fullscreenPage.tab)) this.leaveHtmlFullscreen(true);
    const { width, height } = this.win.getContentBounds();
    this.shell.setBounds({ x: 0, y: 0, width, height });
    const desired = new Set<WebContentsView>();
    const rect = this.layout;
    const active = this.active;
    const split = this.room.split ? this.tab(this.room.split) : undefined;
    const ready = (tab?: BrowserTab): tab is BrowserTab & { view: WebContentsView } => Boolean(tab?.view &&
      !tab.inactivityClose && !tab.sleep?.confirmed && tab.state.url && !tab.state.error && (!tab.pendingUrl || originOf(tab.pendingUrl) === originOf(tab.state.url)));
    const fullscreenView = this.fullscreenPage?.tab.view;
    if (fullscreenView) {
      fullscreenView.setBounds({ x: 0, y: 0, width, height });
      desired.add(fullscreenView);
    } else if (this.loaded && rect && this.panel === 'browse' && !this.permission && rect.width > 8 && rect.height > 8) {
      const x = Math.max(0, Math.round(rect.x));
      const y = Math.max(this.browserFullscreen ? 0 : 76, Math.round(rect.y));
      const areaWidth = Math.min(Math.round(rect.width), width - x);
      const areaHeight = Math.min(Math.round(rect.height), height - y);
      if (areaWidth > 8 && areaHeight > 8) {
        const divided = Boolean(split && areaWidth >= 510);
        const leftWidth = divided ? Math.floor((areaWidth - 6) / 2) : areaWidth;
        if (ready(active)) {
          active.view.setBounds({ x, y, width: leftWidth, height: areaHeight });
          desired.add(active.view);
        }
        if (divided && ready(split)) {
          split.view.setBounds({ x: x + leftWidth + 6, y, width: areaWidth - leftWidth - 6, height: areaHeight });
          desired.add(split.view);
        }
      }
    }
    let changed = false;
    for (const view of this.attached) {
      if (desired.has(view)) continue;
      this.win.contentView.removeChildView(view);
      this.attached.delete(view);
      changed = true;
    }
    for (const view of desired) {
      if (this.attached.has(view)) continue;
      this.win.contentView.addChildView(view);
      this.attached.add(view);
      changed = true;
    }
    if (changed) this.notify();
  }

  private release(tab: BrowserTab, contentsAlreadyDestroyed = false): void {
    this.desktop.inactivity.remove(tab);
    tab.inactivityClose = undefined;
    tab.sleep = undefined;
    tab.sleepFormProtected = false;
    tab.openAfterClose = undefined;
    tab.faviconRequest?.abort();
    tab.faviconRequest = undefined;
    if (this.permission?.tab === tab) this.dismissPermission();
    this.once.delete(tab.state.id);
    const view = tab.view;
    if (!view) return;
    if (this.fullscreenPage?.tab === tab) this.leaveHtmlFullscreen(false);
    this.closeDocumentPip(tab);
    tab.view = null;
    ++tab.navigationVersion;
    tab.restoring = false;
    tab.pendingUrl = '';
    tab.state.loading = false;
    tab.state.audible = false;
    tab.playingMedia = 0;
    tab.mediaGranted = false;
    tab.htmlFullscreen = false;
    this.desktop.updateMediaPriority(tab, false);
    if (tab.contentsId !== undefined) this.desktop.pages.delete(tab.contentsId);
    tab.contentsId = undefined;
    if (this.attached.delete(view) && !this.win.isDestroyed()) this.win.contentView.removeChildView(view);
    const contents = contentsAlreadyDestroyed ? undefined : view.webContents;
    if (contents && !contents.isDestroyed()) {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }));
      contents.close({ waitForBeforeUnload: false });
    }
  }

  private dispose(): void {
    if (this.disposed) return;
    this.remember();
    this.disposed = true;
    this.closeDocumentPip();
    if (this.pendingNotify) clearImmediate(this.pendingNotify);
    this.dismissPermission();
    let slotsChanged = false;
    for (const room of this.rooms.values()) for (const tab of room.tabs) {
      if (!this.primary && this.desktop.keepActive.release(tab.slotKey)) slotsChanged = true;
      this.release(tab);
    }
    if (!this.shell.webContents.isDestroyed()) this.shell.webContents.close();
    this.desktop.closeWindow(this);
    if (slotsChanged) this.desktop.keepActiveChanged(false);
  }
}
