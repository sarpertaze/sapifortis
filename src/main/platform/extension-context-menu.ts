import { ipcMain, webContents } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions, ServiceWorkerMain, Session, WebContents, WebFrameMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { SidePanelEvent, SidePanelEventInfo, SidePanelEventOrigin } from './extension-side-panel';

const channel = 'sapifortis:extension-compat';
const calls = `${channel}:call`;
const clicks = `${channel}:click`;
const installs = `${channel}:installed`;
const auxiliaryEvents = `${channel}:auxiliary`;
const browserEvents = `${channel}:browser-event`;
const extensionPattern = /^[a-p]{32}$/u;
const menuContexts = new Set(['all', 'page', 'frame', 'selection', 'link', 'editable', 'image', 'video', 'audio']);
const menuTypes = new Set(['normal', 'checkbox', 'radio', 'separator']);
const panelMethods = new Set(['open', 'close', 'setOptions', 'getOptions', 'setPanelBehavior', 'getPanelBehavior']);
const auxiliaryMethods = new Map<string, CompatPermission>([
  ['history.search', 'history'], ['bookmarks.get', 'bookmarks'], ['bookmarks.getTree', 'bookmarks'],
  ['debugger.attach', 'debugger'], ['debugger.detach', 'debugger'], ['debugger.getTargets', 'debugger'],
  ['debugger.sendCommand', 'debugger'],
]);
const contextLimit = 96;

export type CompatPermission = 'contextMenus' | 'tabs' | 'sidePanel' | 'history' | 'bookmarks' | 'debugger' | 'webNavigation' | 'downloads' | 'offscreen';
const browserEventPermissions = {
  'commands.onCommand': undefined,
  'sidePanel.onOpened': 'sidePanel',
  'sidePanel.onClosed': 'sidePanel',
  'windows.onFocusChanged': undefined,
  'webNavigation.onCommitted': 'webNavigation',
  'webNavigation.onCompleted': 'webNavigation',
  'webNavigation.onCreatedNavigationTarget': 'webNavigation',
  'downloads.onCreated': 'downloads',
  'downloads.onChanged': 'downloads',
} as const;
export type CompatBrowserEvent = keyof typeof browserEventPermissions;
export type CompatWindowMethod = 'get' | 'getAll' | 'getCurrent';
export type CompatNavigationMethod = 'getFrame' | 'getAllFrames';
export type CompatTabsMethod = 'get' | 'query';
const windowMethods = new Set<string>(['get', 'getAll', 'getCurrent']);
const navigationMethods = new Set<string>(['getFrame', 'getAllFrames']);
const chatGptTabMentions = Object.freeze({ id: 'hehggadaopoacecdllhhajmbjkdcmajg', port: 'search_browser_tab_mentions' });
export interface CompatTab {
  id: number;
  windowId: number;
  index: number;
  active: boolean;
  pinned: boolean;
  incognito: boolean;
  url: string;
  title: string;
  pendingUrl?: string;
  favIconUrl?: string;
  status?: 'loading' | 'complete';
  highlighted?: boolean;
  audible?: boolean;
  mutedInfo?: { muted: boolean };
  discarded?: boolean;
  groupId?: number;
  lastAccessed?: number;
}

export interface CompatWindow {
  id: number;
  focused: boolean;
  incognito: boolean;
  type: 'normal';
  state: string;
  top: number;
  left: number;
  width: number;
  height: number;
  tabs?: CompatTab[];
}

export interface CompatCaller {
  session: Session;
  extensionId: string;
  contents?: WebContents;
  userGesture: boolean;
  gestureTabId?: number;
}

export interface CompatSidePanelPortSender {
  tabId: number;
  frameId: number;
  id: string;
  url: string;
  origin: string;
  documentId?: string;
  documentLifecycle?: string;
}

interface Options {
  preloadPath: string;
  isApproved(session: Session, id: string, permission: CompatPermission): boolean;
  /** Approval of the running extension independent of any individual manifest permission. */
  isRunning?(session: Session, id: string): boolean;
  canReadTab?(session: Session, id: string, url: string): boolean;
  ownsFrame?(contents: WebContents, session: Session, id: string): boolean;
  tabFor(contents: WebContents): CompatTab | undefined;
  tabs?(caller: CompatCaller, method: CompatTabsMethod, args: unknown[]): CompatTab | CompatTab[] | Promise<CompatTab | CompatTab[]>;
  sidePanel?(caller: CompatCaller, method: string, args: unknown[]): unknown;
  window?(caller: CompatCaller, method: CompatWindowMethod, args: unknown[]): CompatWindow | CompatWindow[] | Promise<CompatWindow | CompatWindow[]>;
  navigation?(caller: CompatCaller, method: CompatNavigationMethod, args: unknown[]): unknown;
  sidePanelPortSender?(caller: CompatCaller, sender: CompatSidePanelPortSender): boolean;
  createTab?(caller: CompatCaller, details: unknown): CompatTab | Promise<CompatTab>;
  auxiliary?(caller: CompatCaller, method: string, args: unknown[]): unknown;
  loadItems?(session: Session, id: string): unknown;
  saveItems?(session: Session, id: string, items: unknown): void;
}

type ItemId = string | number;
type State = ReturnType<typeof createState>;
type Sender = { id: string; session: Session; state: State; worker?: ServiceWorkerMain; frame?: WebFrameMain; contents?: WebContents };
type Item = {
  id: ItemId; parentId?: ItemId; title: string; type: string; contexts: string[];
  documents: string[]; targets: string[]; enabled: boolean; visible: boolean; checked: boolean;
};
type BrowserEventFilter = { hostEquals?: string; urlPrefix?: string };
type BrowserSubscription = { event: CompatBrowserEvent; filters: BrowserEventFilter[]; count: number };
type BrowserSubscriptions = { versionId?: number; entries: Map<string, BrowserSubscription> };
type PendingPanelClose = {
  id: string;
  info: SidePanelEventInfo;
  complete: Promise<boolean>;
  settle: (ok: boolean) => void;
  acknowledgement?: { proof: string; worker: ServiceWorkerMain };
};

const sidePanelCloseTimeout = 2000;

function panelCloseKey(id: string, tabId: number) { return `${id}:${tabId}`; }

function createState() {
  return {
    preloadIds: [] as string[],
    items: new Map<string, Map<ItemId, Item>>(),
    frames: new Map<WebFrameMain, { id: string; contents: WebContents }>(),
    workers: new Map<number, ServiceWorkerMain>(),
    browserSubscriptions: new Map<string | WebFrameMain, BrowserSubscriptions>(),
    gestures: new Map<number, { id: string; tabId: number; until: number }>(),
    commandGestures: new Map<number, { id: string; tabId: number; until: number; proof: string }>(),
    panelCloses: new Map<string, PendingPanelClose>(),
    cleanup: () => {},
    nextId: 1,
  };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid extension options.');
  return value as Record<string, unknown>;
}

function browserEvent(name: unknown): CompatBrowserEvent | undefined {
  return typeof name === 'string' && Object.hasOwn(browserEventPermissions, name) ? name as CompatBrowserEvent : undefined;
}

function browserEventFilters(event: CompatBrowserEvent, value: unknown): BrowserEventFilter[] {
  if (value === undefined || value === null) return [];
  if (!event.startsWith('webNavigation.')) throw new Error('This browser event does not support a URL filter.');
  const config = object(value);
  if (Object.keys(config).length !== 1 || !Array.isArray(config.url) || !config.url.length || config.url.length > 32) {
    throw new Error('Provide a supported navigation URL filter.');
  }
  return config.url.map((filter) => {
    const fields = object(filter);
    if (!Object.keys(fields).length || Object.keys(fields).some((key) => key !== 'hostEquals' && key !== 'urlPrefix')) {
      throw new Error('This navigation URL filter is unsupported.');
    }
    const { hostEquals, urlPrefix } = fields;
    if ((hostEquals === undefined && urlPrefix === undefined) ||
        (hostEquals !== undefined && (typeof hostEquals !== 'string' || !hostEquals || hostEquals.length > 253)) ||
        (urlPrefix !== undefined && (typeof urlPrefix !== 'string' || !urlPrefix || urlPrefix.length > 2048))) {
      throw new Error('Invalid navigation URL filter.');
    }
    return { hostEquals: typeof hostEquals === 'string' ? hostEquals.toLowerCase() : undefined,
      urlPrefix: typeof urlPrefix === 'string' ? urlPrefix : undefined };
  });
}

function browserEventMatches(subscription: BrowserSubscription, event: CompatBrowserEvent, url?: URL) {
  if (subscription.event !== event) return false;
  return subscription.filters.length === 0 || Boolean(url && subscription.filters.some((filter) =>
    (!filter.hostEquals || url.hostname === filter.hostEquals) && (!filter.urlPrefix || url.href.startsWith(filter.urlPrefix))));
}

function originId(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'chrome-extension:' && !url.port && !url.username && !url.password && extensionPattern.test(url.hostname)) return url.hostname;
  } catch { /* Browser-assigned URL is unavailable. */ }
}

function webUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) return url;
  } catch { /* No eligible document URL. */ }
}

function matchParts(pattern: string) {
  return /^(\*|https?):\/\/(\*|(?:\*\.)?[a-z\d](?:[a-z\d.-]*[a-z\d])?)(\/[^\r\n]*)$/iu.exec(pattern);
}

function matchUrl(pattern: string, value: string) {
  const url = webUrl(value);
  if (!url) return false;
  if (pattern === '<all_urls>') return true;
  const parts = matchParts(pattern);
  if (!parts) return false;
  const [, scheme, hostname, path] = parts;
  const host = hostname.toLowerCase();
  if (scheme !== '*' && `${scheme.toLowerCase()}:` !== url.protocol) return false;
  const hostMatches = host === '*' || (host.startsWith('*.') ?
    url.hostname === host.slice(2) || url.hostname.endsWith(`.${host.slice(2)}`) : url.hostname === host);
  if (!hostMatches) return false;
  // A URL-pattern star is the only wildcard. Ordered literal fragments avoid backtracking regular expressions.
  const fragments = path.split('*');
  const target = url.pathname + url.search;
  if (fragments.length === 1) return target === path;
  const first = fragments.shift()!;
  const last = fragments.pop()!;
  if (!target.startsWith(first) || !target.endsWith(last) || first.length + last.length > target.length) return false;
  let offset = first.length;
  const limit = target.length - last.length;
  for (const fragment of fragments) {
    const next = target.indexOf(fragment, offset);
    if (next < 0 || next + fragment.length > limit) return false;
    offset = next + fragment.length;
  }
  return true;
}

export { matchUrl as matchExtensionUrl };

function patterns(value: unknown) {
  if (!Array.isArray(value) || value.length > 32 || value.some((entry) => typeof entry !== 'string' || entry.length > 512 ||
    (entry !== '<all_urls>' && !matchParts(entry)))) throw new Error('Unsupported or malformed context menu URL pattern.');
  return value as string[];
}

function itemId(value: unknown): ItemId {
  if ((typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
    (typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\x00-\x1f\x7f]/u.test(value))) return value;
  throw new Error('Invalid context menu item ID.');
}

function editItems(items: Map<ItemId, Item>, id: ItemId, fields: Record<string, unknown>, previous?: Item) {
  const next: Item = previous ? { ...previous } : {
    id, title: '', type: 'normal', contexts: ['page'], documents: [], targets: [], enabled: true, visible: true, checked: false,
  };
  if ('title' in fields) {
    if (typeof fields.title !== 'string' || fields.title.length > 300 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(fields.title)) throw new Error('Invalid context menu title.');
    next.title = fields.title;
  }
  if ('type' in fields) {
    if (typeof fields.type !== 'string' || !menuTypes.has(fields.type)) throw new Error('Unsupported context menu item type.');
    next.type = fields.type;
  }
  if (next.type !== 'separator' && !next.title.trim()) throw new Error('A context menu title is required.');
  if ('contexts' in fields) {
    if (!Array.isArray(fields.contexts) || !fields.contexts.length || fields.contexts.length > menuContexts.size ||
      fields.contexts.some((entry) => typeof entry !== 'string' || !menuContexts.has(entry))) throw new Error('Unsupported context menu location.');
    next.contexts = fields.contexts;
  }
  for (const key of ['checked', 'enabled', 'visible'] as const) {
    if (!(key in fields)) continue;
    if (typeof fields[key] !== 'boolean') throw new Error('Invalid context menu state.');
    next[key] = fields[key];
  }
  if ('documentUrlPatterns' in fields) next.documents = patterns(fields.documentUrlPatterns);
  if ('targetUrlPatterns' in fields) next.targets = patterns(fields.targetUrlPatterns);
  if ('parentId' in fields) next.parentId = itemId(fields.parentId);
  let parent = next.parentId;
  for (let depth = 0; parent !== undefined; depth++) {
    if (depth >= 5 || parent === id) throw new Error('The context menu hierarchy is too deep or cyclic.');
    const item = items.get(parent);
    if (!item || item.type === 'separator') throw new Error('Unknown or invalid parent context menu item.');
    parent = item.parentId;
  }
  if (next.type === 'separator' && [...items.values()].some((item) => item.parentId === id)) throw new Error('A separator cannot contain menu items.');
  return next;
}

function remove(items: Map<ItemId, Item>, id: ItemId) {
  if (!items.delete(id)) throw new Error('Unknown context menu item.');
  for (const item of items.values()) if (item.parentId === id) remove(items, item.id);
}

function normalizeRadio(items: Map<ItemId, Item>, item: Item) {
  if (item.type !== 'radio' || !item.checked) return;
  const siblings = [...items.values()].filter((other) => other.parentId === item.parentId);
  const index = siblings.indexOf(item);
  for (const step of [-1, 1]) {
    for (let offset = index + step; siblings[offset]?.type === 'radio'; offset += step) siblings[offset].checked = false;
  }
}

function decodeItems(raw: unknown) {
  const items = new Map<ItemId, Item>();
  if (raw === undefined || raw === null) return items;
  const payload = object(raw);
  if (payload.version !== 1 || !Array.isArray(payload.items) || payload.items.length > contextLimit) throw new Error('Invalid stored context menus.');
  const configuration = payload.items.map(object);
  for (const fields of configuration) {
    const { parentId: _parent, ...own } = fields;
    const id = itemId(own.id);
    if (items.has(id)) throw new Error('Duplicate stored context menu item.');
    items.set(id, editItems(items, id, own));
  }
  // Restore all parent links before validating the complete graph, including cycles.
  for (const next of configuration) if ('parentId' in next) items.get(itemId(next.id))!.parentId = itemId(next.parentId);
  for (const [id, item] of items) editItems(items, id, {}, item);
  return items;
}

function encodeItems(items: Map<ItemId, Item>) {
  return { version: 1, items: [...items.values()].map(({ documents, targets, parentId, ...item }) => ({ ...item,
    ...(parentId === undefined ? {} : { parentId }), documentUrlPatterns: documents, targetUrlPatterns: targets })) };
}

function shieldTab(tab: CompatTab, readSensitive: boolean) {
  if (readSensitive) return tab;
  const { url: _url, title: _title, pendingUrl: _pendingUrl, favIconUrl: _favIconUrl, ...publicFields } = tab;
  return publicFields;
}

export class ExtensionContextMenu {
  private readonly sessions = new Map<Session, State>();

  constructor(private readonly options: Options) {
    ipcMain.on(channel, this.frameSync);
    ipcMain.handle(calls, this.frameCall);
  }

  configureSession(session: Session) {
    if (this.sessions.has(session)) return;
    const state = createState();
    this.sessions.set(session, state);
    try {
      for (const type of ['frame', 'service-worker'] as const) {
        state.preloadIds.push(session.registerPreloadScript({ type, includeGlobs: ['chrome-extension://*/*'], filePath: this.options.preloadPath }));
      }
    } catch (error) {
      for (const id of state.preloadIds) session.unregisterPreloadScript(id);
      this.sessions.delete(session);
      throw error;
    }
    const running = ({ versionId, runningStatus }: Electron.Event<Electron.ServiceWorkersRunningStatusChangedEventParams>) => {
      if (runningStatus === 'stopped') {
        state.workers.delete(versionId);
        state.gestures.delete(versionId);
        state.commandGestures.delete(versionId);
        return;
      }
      if (state.workers.has(versionId)) return;
      const worker = session.serviceWorkers.getWorkerFromVersionID(versionId);
      if (!worker) return;
      const id = this.workerId(worker);
      if (!id) return;
      state.workers.set(versionId, worker);
      const trusted = (source: ServiceWorkerMain, eventSession: Session) => {
        if (source !== worker || eventSession !== session || this.workerId(source) !== id || !this.running(session, id)) return undefined;
        return { id, session, state, worker };
      };
      worker.ipc.on(channel, (event, method: unknown, args: unknown) => {
        event.returnValue = this.reply(trusted(event.serviceWorker, event.session), method, args);
      });
      worker.ipc.handle(calls, (event, method: unknown, args: unknown, gesture: unknown) =>
        this.invoke(trusted(event.serviceWorker, event.session), method, args, gesture));
    };
    const unloaded = (_event: Electron.Event, extension: Electron.Extension) => this.unload(session, extension.id);
    session.serviceWorkers.on('running-status-changed', running);
    session.extensions.on('extension-unloaded', unloaded);
    state.cleanup = () => {
      session.serviceWorkers.off('running-status-changed', running);
      session.extensions.off('extension-unloaded', unloaded);
      for (const id of state.preloadIds) session.unregisterPreloadScript(id);
      for (const worker of state.workers.values()) if (!worker.isDestroyed()) {
        worker.ipc.removeAllListeners(channel);
        worker.ipc.removeHandler(calls);
      }
      for (const close of state.panelCloses.values()) close.settle(false);
    };
  }

  unload(session: Session, id: string) {
    const state = this.sessions.get(session);
    if (!state) return;
    state.items.delete(id);
    state.browserSubscriptions.delete(id);
    for (const [frame, entry] of state.frames) if (entry.id === id) {
      state.frames.delete(frame);
      state.browserSubscriptions.delete(frame);
    }
    for (const [version, gesture] of state.gestures) if (gesture.id === id) state.gestures.delete(version);
    for (const [version, gesture] of state.commandGestures) if (gesture.id === id) state.commandGestures.delete(version);
    for (const close of state.panelCloses.values()) if (close.id === id) close.settle(false);
  }

  async dispatchInstalled(session: Session, id: string, previousVersion?: string): Promise<boolean> {
    const state = this.sessions.get(session);
    const extensionVersion = session.extensions.getExtension(id)?.version;
    const approved = () => Boolean(state && this.sessions.get(session) === state && this.running(session, id) &&
      extensionVersion && session.extensions.getExtension(id)?.version === extensionVersion && this.options.isApproved(session, id, 'contextMenus'));
    if (!extensionPattern.test(id)) return false;
    // loadExtension resolves before the background service worker starts registering.
    for (const wait of [0, 35, 90, 180, 350, 600, 900]) {
      if (wait) await delay(wait);
      if (!approved()) return false;
      try {
        const worker = await session.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`);
        if (!approved()) return false;
        if (this.workerId(worker) !== id || state?.workers.get(worker.versionId) !== worker) continue;
        worker.send(installs, previousVersion ? { reason: 'update', previousVersion } : { reason: 'install' });
        return true;
      } catch { /* The authorized worker may still be registering. */ }
    }
    return false;
  }

  private running(session: Session, id: string) {
    return this.options.isRunning?.(session, id) ?? Boolean(session.extensions.getExtension(id));
  }

  private workerId(worker: ServiceWorkerMain) {
    if (worker.isDestroyed()) return undefined;
    const id = originId(worker.scope);
    return id && id === originId(worker.scriptURL) ? id : undefined;
  }

  private frameSender(event: IpcMainEvent | IpcMainInvokeEvent): Sender | undefined {
    const contents = event.sender;
    const frame = event.senderFrame;
    if (contents.isDestroyed() || !frame || frame.detached || frame.isDestroyed()) return undefined;
    const session = contents.session;
    const state = this.sessions.get(session);
    const id = originId(frame.url);
    if (!state || !id || originId(frame.origin) !== id || !this.running(session, id)) return undefined;
    const tab = this.options.tabFor(contents);
    if (tab?.incognito || (!tab && !this.options.ownsFrame?.(contents, session, id))) return undefined;
    return { id, session, state, frame, contents };
  }

  private readonly frameSync = (event: IpcMainEvent, method: unknown, args: unknown) => {
    event.returnValue = this.reply(this.frameSender(event), method, args);
  };

  private readonly frameCall = (event: IpcMainInvokeEvent, method: unknown, args: unknown, gesture: unknown) =>
    this.invoke(this.frameSender(event), method, args, gesture);

  private approved(sender: Sender, permission: CompatPermission) {
    return this.options.isApproved(sender.session, sender.id, permission);
  }

  private canReceiveBrowserEvent(session: Session, id: string, event: CompatBrowserEvent) {
    const permission = browserEventPermissions[event];
    return this.running(session, id) && (permission ? this.options.isApproved(session, id, permission) :
      event === 'commands.onCommand' || Boolean(this.options.window));
  }

  private readTab(sender: Pick<Sender, 'session' | 'id'>, tab: CompatTab) {
    return shieldTab(tab, this.options.isApproved(sender.session, sender.id, 'tabs') ||
      originId(tab.url) === sender.id || this.options.canReadTab?.(sender.session, sender.id, tab.url) === true);
  }

  private readWindow(sender: Sender, window: CompatWindow) {
    const { tabs, ...fields } = window;
    return tabs ? { ...fields, tabs: tabs.filter((tab) => !tab.incognito && tab.windowId === window.id).map((tab) => this.readTab(sender, tab)) } : fields;
  }

  private reply(sender: Sender | undefined, method: unknown, args: unknown) {
    try {
      if (!sender || typeof method !== 'string' || !Array.isArray(args) || args.length > 2) throw new Error('The extension action was not authorized.');
      const value = this.synchronous(sender, method, args);
      return { ok: true as const, value };
    } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : 'Extension action failed.' }; }
  }

  private itemsFor(state: State, session: Session, id: string) {
    const existing = state.items.get(id);
    if (existing) return existing;
    let items = new Map<ItemId, Item>();
    try { items = decodeItems(this.options.loadItems?.(session, id)); } catch { /* Corrupt saved menus cannot dispatch. */ }
    state.items.set(id, items);
    return items;
  }

  private save(state: State, session: Session, id: string, items: Map<ItemId, Item>) {
    this.options.saveItems?.(session, id, encodeItems(items));
    state.items.set(id, items);
  }

  private synchronous(sender: Sender, method: string, args: unknown[]) {
    const { id, state } = sender;
    if (method === 'bootstrap') {
      const contextMenus = this.approved(sender, 'contextMenus');
      const debuggerApproved = Boolean(this.options.auxiliary) && this.approved(sender, 'debugger');
      const windows = Boolean(this.options.window);
      const webNavigation = this.approved(sender, 'webNavigation');
      const downloads = this.approved(sender, 'downloads');
      if (sender.frame && sender.contents) {
        for (const frame of state.frames.keys()) if (frame.detached || frame.isDestroyed()) {
          state.frames.delete(frame);
          state.browserSubscriptions.delete(frame);
        }
        if (state.frames.size < 256) state.frames.set(sender.frame, { id, contents: sender.contents });
      }
      return { contextMenus, installEvents: contextMenus && Boolean(sender.worker), tabs: true, createTab: Boolean(this.options.createTab),
        sidePanel: Boolean(this.options.sidePanel) && this.approved(sender, 'sidePanel'), debugger: debuggerApproved,
        history: Boolean(this.options.auxiliary) && this.approved(sender, 'history'),
        bookmarks: Boolean(this.options.auxiliary) && this.approved(sender, 'bookmarks'), windows, webNavigation,
        readNavigation: webNavigation && Boolean(this.options.navigation), downloads, commands: true, tabLookup: Boolean(this.options.tabs),
        kernelPort: this.canClassifySidePanelPort(sender) && this.approved(sender, 'offscreen') ? 'browser-use-kernel:' : undefined,
        sidePanelPort: this.canClassifySidePanelPort(sender) ? chatGptTabMentions.port : undefined };
    }
    // Electron assigns a synthetic tab to an offscreen document. Verify its live
    // frame tree before representing the kernel port as a non-tab connection.
    if (method === 'runtime.kernelPortSender') {
      if (!this.canClassifySidePanelPort(sender) || !this.approved(sender, 'offscreen') ||
        typeof args[0] !== 'string' || !args[0].startsWith('browser-use-kernel:')) return false;
      const { tabId, frameId, id: nativeId, url, origin, documentLifecycle } = object(args[1]);
      if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 1 ||
        nativeId !== id || origin !== `chrome-extension://${id}` || documentLifecycle !== 'active' ||
        typeof url !== 'string' || url.length > 16384) return false;
      const scope = args[0].slice('browser-use-kernel:'.length);
      if (!scope || url !== `${origin}/js-kernel-host.html?scopeId=${encodeURIComponent(scope)}`) return false;
      const contents = webContents.fromId(tabId);
      if (!contents || contents.isDestroyed() || contents.session !== sender.session ||
        contents.getType() !== 'remote' || contents.getURL() !== `${origin}/js-kernel-offscreen.html`) return false;
      const parent = contents.mainFrame;
      return parent.origin === origin && parent.frames.some(frame => !frame.detached && !frame.isDestroyed() &&
        frame.parent === parent && frame.frameTreeNodeId === frameId && frame.url === url && frame.origin === origin);
    }
    if (method === 'runtime.sidePanelPortSender') {
      if (!this.canClassifySidePanelPort(sender) || args.length !== 2 || args[0] !== chatGptTabMentions.port) return false;
      const { tabId, frameId, id: nativeId, url, origin, documentId, documentLifecycle } = object(args[1]);
      if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 1 ||
        typeof frameId !== 'number' || !Number.isSafeInteger(frameId) || frameId < 1 || nativeId !== id ||
        typeof url !== 'string' || url.length > 16384 || origin !== 'https://chatgpt.com' ||
        (documentId !== undefined && (typeof documentId !== 'string' || documentId.length > 64)) ||
        (documentLifecycle !== undefined && documentLifecycle !== 'active')) return false;
      return this.options.sidePanelPortSender!({ session: sender.session, extensionId: id, userGesture: false },
        { tabId, frameId, id, url, origin, documentId, documentLifecycle });
    }
    if (method === 'browserEvents.add' || method === 'browserEvents.remove') {
      const event = browserEvent(args[0]);
      const key = sender.worker ? sender.id : sender.frame;
      if (!key || !event || !this.canReceiveBrowserEvent(sender.session, id, event) ||
        (sender.frame && !state.frames.has(sender.frame))) throw new Error('This browser event is unavailable.');
      const filters = browserEventFilters(event, args[1]);
      const subscriptionKey = JSON.stringify([event, filters]);
      const versionId = sender.worker?.versionId;
      let subscriptions = state.browserSubscriptions.get(key);
      if (!subscriptions || subscriptions.versionId !== versionId) {
        subscriptions = { versionId, entries: new Map() };
        state.browserSubscriptions.set(key, subscriptions);
      }
      const previous = subscriptions.entries.get(subscriptionKey);
      if (method === 'browserEvents.remove') {
        if (previous && previous.count > 1) previous.count--;
        else subscriptions.entries.delete(subscriptionKey);
      } else {
        if (previous ? previous.count >= contextLimit : subscriptions.entries.size >= contextLimit) {
          throw new Error('Too many browser event subscriptions.');
        }
        subscriptions.entries.set(subscriptionKey, { event, filters, count: (previous?.count ?? 0) + 1 });
      }
      return;
    }
    if (method === 'tabs.getCurrent') {
      const tab = sender.contents && this.options.tabFor(sender.contents);
      return tab && !tab.incognito ? this.readTab(sender, tab) : undefined;
    }
    if (!this.approved(sender, 'contextMenus')) throw new Error('Context menus permission was not approved.');
    if (method === 'contextMenus.removeAll') { this.save(state, sender.session, id, new Map()); return; }
    const items = new Map([...this.itemsFor(state, sender.session, id)].map(([key, item]) => [key, { ...item }]));
    if (method === 'contextMenus.create') {
      if (items.size >= contextLimit) throw new Error('Too many context menu items.');
      const fields = object(args[0]);
      while (fields.id === undefined && items.has(state.nextId)) state.nextId++;
      const item = fields.id === undefined ? state.nextId++ : itemId(fields.id);
      if (items.has(item)) throw new Error('Duplicate context menu item ID.');
      const model = editItems(items, item, fields);
      items.set(item, model);
      normalizeRadio(items, model);
      this.save(state, sender.session, id, items);
      return item;
    }
    const item = itemId(args[0]);
    const previous = items?.get(item);
    if (!previous) throw new Error('Unknown context menu item.');
    if (method === 'contextMenus.remove') { remove(items, item); this.save(state, sender.session, id, items); return; }
    if (method === 'contextMenus.update') {
      const model = editItems(items, item, object(args[1]), previous);
      items.set(item, model);
      normalizeRadio(items, model);
      for (const [key, entry] of items) editItems(items, key, {}, entry);
      this.save(state, sender.session, id, items);
      return;
    }
    throw new Error('Unsupported extension action.');
  }

  private canClassifySidePanelPort(sender: Sender) {
    return sender.id === chatGptTabMentions.id && Boolean(sender.worker && this.options.sidePanelPortSender) &&
      this.approved(sender, 'sidePanel') && this.approved(sender, 'tabs');
  }

  private async invoke(sender: Sender | undefined, method: unknown, args: unknown, frameGesture: unknown) {
    if (method === 'tabs.get' || method === 'tabs.query') {
      try {
        if (!sender || !this.options.tabs || !Array.isArray(args) || args.length !== 1) {
          throw new Error('The extension action was not authorized.');
        }
        const caller = { session: sender.session, extensionId: sender.id, contents: sender.contents, userGesture: false };
        if (method === 'tabs.query') {
          const tabs = await this.options.tabs(caller, 'query', args);
          if (!Array.isArray(tabs)) throw new Error('The browser did not return a list of tabs.');
          return { ok: true as const, value: tabs.filter((tab) => !tab.incognito).map((tab) => this.readTab(sender, tab)) };
        }
        const tab = await this.options.tabs(caller, 'get', args);
        if (Array.isArray(tab) || tab.incognito) throw new Error('The requested tab is outside the extension profile.');
        return { ok: true as const, value: this.readTab(sender, tab) };
      } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : 'Extension action failed.' }; }
    }
    if (method === 'browserEvents.panelCloseAcknowledged') {
      if (!sender?.worker || !Array.isArray(args) || args.length !== 1 || typeof args[0] !== 'string') {
        return { ok: false as const, error: 'The panel close acknowledgement was not authorized.' };
      }
      const close = [...sender.state.panelCloses.values()].find((entry) => entry.id === sender.id &&
        entry.acknowledgement?.worker === sender.worker && entry.acknowledgement?.proof === args[0]);
      close?.settle(true);
      return { ok: Boolean(close) };
    }
    if (typeof method === 'string' && (method.startsWith('windows.') || method.startsWith('webNavigation.'))) {
      try {
        if (!sender || !Array.isArray(args) || args.length > 2) throw new Error('The extension action was not authorized.');
        const caller = { session: sender.session, extensionId: sender.id, contents: sender.contents, userGesture: false };
        const [namespace, action] = method.split('.');
        if (namespace === 'windows' && windowMethods.has(action) && this.options.window && method === `windows.${action}`) {
          const windows = await this.options.window(caller, action as CompatWindowMethod, args);
          if (Array.isArray(windows)) {
            return { ok: true as const, value: windows.filter((window) => !window.incognito).map((window) => this.readWindow(sender, window)) };
          }
          if (windows.incognito) throw new Error('The requested window is outside the extension profile.');
          return { ok: true as const, value: this.readWindow(sender, windows) };
        }
        if (namespace === 'webNavigation' && navigationMethods.has(action) && this.options.navigation &&
          this.approved(sender, 'webNavigation') && method === `webNavigation.${action}`) {
          return { ok: true as const, value: await this.options.navigation(caller, action as CompatNavigationMethod, args) };
        }
        throw new Error('This browser method is unavailable.');
      } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : 'Extension action failed.' }; }
    }
    const permission = typeof method === 'string' ? auxiliaryMethods.get(method) : undefined;
    if (permission && typeof method === 'string') {
      try {
        if (!sender || !this.options.auxiliary || !this.approved(sender, permission) || !Array.isArray(args) || args.length > 3) {
          throw new Error('The extension action was not authorized.');
        }
        const value = await this.options.auxiliary({
          session: sender.session, extensionId: sender.id, contents: sender.contents, userGesture: false,
        }, method, args);
        return { ok: true as const, value };
      } catch (error) {
        return { ok: false as const, error: error instanceof Error ? error.message : 'Extension action failed.' };
      }
    }
    if (typeof method !== 'string' || (!method.startsWith('sidePanel.') && method !== 'tabs.create')) return this.reply(sender, method, args);
    try {
      const action = method.slice(10);
      if (!sender || !Array.isArray(args) || args.length > 1) throw new Error('The extension action was not authorized.');
      const createsTab = method === 'tabs.create';
      if (createsTab ? !this.options.createTab :
        !panelMethods.has(action) || !this.options.sidePanel || !this.approved(sender, 'sidePanel')) {
        throw new Error('The extension action was not authorized.');
      }
      const { session, id, contents, worker, state } = sender;
      const commandLease = worker && typeof frameGesture === 'string' ? state.commandGestures.get(worker.versionId) : undefined;
      const lease = commandLease && commandLease.proof === frameGesture ? commandLease :
        worker && typeof frameGesture !== 'string' ? state.gestures.get(worker.versionId) : undefined;
      const workerGesture = lease?.id === id && lease.until >= Date.now();
      const tab = contents && this.options.tabFor(contents);
      const userGesture = Boolean((tab?.active && frameGesture === true) || workerGesture);
      if (worker && workerGesture && (createsTab || action === 'open' || action === 'close')) {
        const gestures = commandLease ? state.commandGestures : state.gestures;
        gestures.delete(worker.versionId);
      }
      const caller = { session, extensionId: id, contents, userGesture,
        gestureTabId: workerGesture ? lease?.tabId : userGesture ? tab?.id : undefined };
      if (createsTab && !userGesture) throw new Error('Opening a tab requires a user gesture in an owned tab.');
      const value = createsTab ? this.readTab(sender, await this.options.createTab!(caller, args[0])) :
        await this.options.sidePanel!(caller, action, args);
      if (worker && action === 'setOptions' && args[0] !== undefined) {
        const fields = object(args[0]);
        const close = typeof fields.tabId === 'number' && state.panelCloses.get(panelCloseKey(id, fields.tabId));
        if (close && fields.enabled === false && (fields.path === undefined || fields.path === close.info.path)) {
          const proof = close.acknowledgement?.worker === worker ? close.acknowledgement.proof : randomUUID();
          close.acknowledgement = { proof, worker };
          return { ok: true as const, value, closeAcknowledgement: proof };
        }
      }
      return { ok: true as const, value };
    } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : 'Extension action failed.' }; }
  }

  menuItems(session: Session, contents: WebContents, params: Electron.ContextMenuParams): MenuItemConstructorOptions[] {
    const state = this.sessions.get(session);
    const tab = !contents.isDestroyed() && this.options.tabFor(contents);
    const document = params.frameURL || params.pageURL;
    if (!state || !tab || tab.incognito || contents.session !== session || !webUrl(params.pageURL) || !webUrl(document) ||
      params.formControlType === 'input-password') return [];
    const selection = params.selectionText.slice(0, 8192);
    const contexts = new Set(['all', 'page', ...(params.frameURL && params.frameURL !== params.pageURL ? ['frame'] : []),
      ...(selection ? ['selection'] : []), ...(params.linkURL ? ['link'] : []),
      ...(params.isEditable ? ['editable'] : []), params.mediaType]);
    const output: MenuItemConstructorOptions[] = [];
    for (const { id, name } of session.extensions.getAllExtensions()) {
      if (!this.running(session, id) || !this.options.isApproved(session, id, 'contextMenus')) continue;
      const items = this.itemsFor(state, session, id);
      const eligible = [...items.values()].filter((item) => item.visible && item.contexts.some((context) => contexts.has(context)) &&
        (!item.documents.length || item.documents.some((pattern) => matchUrl(pattern, document))) &&
        (!item.targets.length || item.targets.some((pattern) => matchUrl(pattern, params.linkURL) || matchUrl(pattern, params.srcURL))));
      const menu = (parentId?: ItemId): MenuItemConstructorOptions[] => {
        const entries: MenuItemConstructorOptions[] = [];
        for (const item of eligible) {
          if (item.parentId !== parentId) continue;
          if (item.type === 'separator') {
            if (entries.length && entries.at(-1)?.type !== 'separator') entries.push({ type: 'separator' });
            continue;
          }
          const safeSelection = selection.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, ' ').slice(0, 100);
          const label = item.title.replaceAll('%s', () => safeSelection).replaceAll('&', '&&').slice(0, 300);
          const children = menu(item.id);
          if (children.length) entries.push({ type: 'submenu', label, enabled: item.enabled, submenu: children });
          else entries.push({ label, type: item.type as 'normal' | 'radio' | 'checkbox', enabled: item.enabled,
            checked: item.checked, click: () => void this.dispatch(state, session, id, item, items, contents, tab, params, selection) });
        }
        if (entries.at(-1)?.type === 'separator') entries.pop();
        return entries;
      };
      const fragment = menu();
      if (!fragment.length) continue;
      const label = name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, '').replaceAll('&', '&&').slice(0, 100) || 'Extension';
      output.push({ label, type: 'submenu', submenu: fragment });
    }
    return output;
  }

  private async dispatch(state: State, session: Session, id: string, item: Item, items: Map<ItemId, Item>, contents: WebContents,
    tab: CompatTab, params: Electron.ContextMenuParams, selection: string) {
    const approved = () => this.sessions.get(session) === state && state.items.get(id) === items && items.get(item.id) === item &&
      this.running(session, id) && this.options.isApproved(session, id, 'contextMenus');
    const current = () => !contents.isDestroyed() && contents.getURL() === params.pageURL &&
      this.options.tabFor(contents)?.id === tab.id && (!params.frame || (!params.frame.isDestroyed() && !params.frame.detached &&
        params.frame.url === (params.frameURL || params.pageURL)));
    if (!approved() || !current() || !item.enabled) return;
    const previous = item.checked;
    if (item.type === 'checkbox' || item.type === 'radio') {
      const priorChecks = [...items.values()].map((entry) => [entry, entry.checked] as const);
      item.checked = item.type === 'radio' || !previous;
      normalizeRadio(items, item);
      try { this.save(state, session, id, items); }
      catch { for (const [entry, checked] of priorChecks) entry.checked = checked; return; }
    }
    const info = { menuItemId: item.id, parentMenuItemId: item.parentId, pageUrl: params.pageURL,
      frameId: params.frame && params.frame.parent ? params.frame.frameTreeNodeId : 0,
      frameUrl: webUrl(params.frameURL) ? params.frameURL : undefined, editable: params.isEditable,
      mediaType: ['audio', 'image', 'video'].includes(params.mediaType) ? params.mediaType : undefined,
      linkUrl: webUrl(params.linkURL) ? params.linkURL : undefined, srcUrl: webUrl(params.srcURL) ? params.srcURL : undefined,
      selectionText: selection || undefined, checked: item.type === 'checkbox' || item.type === 'radio' ? item.checked : undefined,
      wasChecked: item.type === 'checkbox' || item.type === 'radio' ? previous : undefined };
    const safeTab = this.readTab({ session, id }, tab);
    for (const [frame, source] of state.frames) {
      if (frame.isDestroyed() || frame.detached || source.contents.isDestroyed() || originId(frame.origin) !== source.id) {
        state.frames.delete(frame);
        continue;
      }
      if (source.id === id && source.contents.session === session &&
        (this.options.tabFor(source.contents) || this.options.ownsFrame?.(source.contents, session, id))) {
        try { frame.send(clicks, info, safeTab); } catch { /* A renderer closed after the checks. */ }
      }
    }
    try {
      const worker = await session.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`);
      if (!approved() || !current() || this.workerId(worker) !== id || state.workers.get(worker.versionId) !== worker) return;
      state.gestures.set(worker.versionId, { id, tabId: tab.id, until: Date.now() + 1500 });
      worker.send(clicks, info, safeTab);
    } catch { /* Legacy extension pages may have no registered service worker. */ }
  }

  dispose() {
    ipcMain.removeListener(channel, this.frameSync);
    ipcMain.removeHandler(calls);
    for (const state of this.sessions.values()) state.cleanup();
    this.sessions.clear();
  }

  emitCompat(session: Session, event: Exclude<CompatBrowserEvent, 'commands.onCommand' | `sidePanel.${SidePanelEvent}`>, args: unknown[]) {
    void this.emitBrowserEvent(session, event, args);
  }

  emitSidePanel(session: Session, id: string, event: SidePanelEvent, info: SidePanelEventInfo, origin?: SidePanelEventOrigin) {
    const delivery = () => this.emitBrowserEvent(session, `sidePanel.${event}`, [info], id);
    const state = this.sessions.get(session);
    if (!state || event !== 'onClosed' || origin !== 'chrome' || info.tabId === undefined) {
      void delivery();
      return;
    }
    const key = panelCloseKey(id, info.tabId);
    state.panelCloses.get(key)?.settle(false);
    let resolve!: (ok: boolean) => void;
    const complete = new Promise<boolean>((settle) => { resolve = settle; });
    const close = { id, info, complete, settle: (ok: boolean) => {
      clearTimeout(deadline);
      if (state.panelCloses.get(key) === close) state.panelCloses.delete(key);
      resolve(ok);
    } } satisfies PendingPanelClose;
    const deadline = setTimeout(() => close.settle(false), sidePanelCloseTimeout);
    deadline.unref();
    state.panelCloses.set(key, close);
    void delivery().then((delivered) => { if (!delivered) close.settle(false); }, () => close.settle(false));
  }

  async dispatchCommand(session: Session, id: string, name: string, contents: WebContents, waitForPanelClose = false,
      panelReady?: () => boolean) {
    const state = this.sessions.get(session);
    const extension = session.extensions.getExtension(id);
    const commands = extension?.manifest.commands;
    const tab = !contents.isDestroyed() && contents.session === session && this.options.tabFor(contents);
    if (!state || !extension || !commands || typeof commands !== 'object' || !Object.hasOwn(commands, name) ||
      name.startsWith('_execute_') || !tab || !tab.active || tab.incognito) return false;
    const expires = Date.now() + (waitForPanelClose ? 5000 : 2000);
    const current = () => {
      if (Date.now() >= expires || this.sessions.get(session) !== state || contents.isDestroyed() || contents.session !== session ||
        !this.running(session, id)) return false;
      const running = session.extensions.getExtension(id);
      const selected = this.options.tabFor(contents);
      return Boolean(running?.version === extension.version && running.path === extension.path && selected?.active &&
        !selected.incognito && selected.id === tab.id && selected.windowId === tab.windowId && selected.url === tab.url);
    };
    const close = waitForPanelClose && state.panelCloses.get(panelCloseKey(id, tab.id));
    if (close && close.info.windowId === tab.windowId && (!await close.complete || !current())) return false;
    const workerScope = `chrome-extension://${id}/`;
    const event = 'commands.onCommand';
    let startingWorker = false;
    const retries = [0, 35, 90, 180, 350, 600];
    if (waitForPanelClose) retries.push(500, 500, 500, 500, 500, 500);
    for (const wait of retries) {
      if (wait) await delay(wait);
      if (!current()) return false;
      const worker = [...state.workers.values()].find((candidate) => this.workerId(candidate) === id);
      const registered = (key: string | WebFrameMain, versionId?: number) => {
        const subscriptions = state.browserSubscriptions.get(key);
        return subscriptions?.versionId === versionId && [...(subscriptions?.entries.values() ?? [])].some((entry) => entry.event === event);
      };
      if ((worker && registered(id, worker.versionId)) ||
        [...state.frames].some(([frame, source]) => source.id === id && !source.contents.isDestroyed() &&
          !frame.isDestroyed() && !frame.detached && originId(frame.origin) === id && registered(frame))) {
        if (panelReady) {
          const until = Math.min(expires - 100, Date.now() + 650);
          while (!panelReady() && Date.now() < until) {
            await delay(20);
            if (!current()) return false;
          }
        }
        return this.emitBrowserEvent(session, event, [name, this.readTab({ session, id }, tab)], id, tab.id, current);
      }
      if (!worker && !startingWorker) {
        startingWorker = true;
        // The worker may still be registering after installation. Keep the click wait bounded.
        void session.serviceWorkers.startWorkerForScope(workerScope).catch(() => { startingWorker = false; });
      }
    }
    return false;
  }

  private async emitBrowserEvent(session: Session, event: CompatBrowserEvent, args: unknown[], targetId?: string,
      gestureTabId?: number, current = () => true) {
    const state = this.sessions.get(session);
    if (!state || !current()) return false;
    const payload = args[0];
    let url: URL | undefined;
    if (payload && typeof payload === 'object' && 'url' in payload && typeof payload.url === 'string') {
      try { url = new URL(payload.url); } catch { return false; }
    }
    const matches = (key: string | WebFrameMain, versionId?: number) => {
      const subscriptions = state.browserSubscriptions.get(key);
      return Boolean(subscriptions && (versionId === undefined || subscriptions.versionId === versionId) &&
        [...subscriptions.entries.values()].some((entry) => browserEventMatches(entry, event, url)));
    };
    let delivered = false;
    const deliveries: Promise<boolean>[] = [];
    for (const [key] of state.browserSubscriptions) {
      if (typeof key === 'string') {
        if ((!targetId || key === targetId) && this.canReceiveBrowserEvent(session, key, event) && matches(key)) {
          deliveries.push(this.emitCompatWorker(state, session, key, event, args, (versionId) => matches(key, versionId), current, gestureTabId));
        }
        continue;
      }
      const source = state.frames.get(key);
      if (!source || key.isDestroyed() || key.detached || source.contents.isDestroyed() || originId(key.origin) !== source.id) {
        state.browserSubscriptions.delete(key);
        state.frames.delete(key);
        continue;
      }
      if ((!targetId || source.id === targetId) && source.contents.session === session &&
        this.canReceiveBrowserEvent(session, source.id, event) && matches(key) &&
        (this.options.tabFor(source.contents) || this.options.ownsFrame?.(source.contents, session, source.id))) {
        try { key.send(browserEvents, event, args); delivered = true; } catch { /* The frame has closed. */ }
      }
    }
    return (await Promise.all(deliveries)).includes(true) || delivered;
  }

  private async emitCompatWorker(state: State, session: Session, id: string, event: CompatBrowserEvent, args: unknown[],
      matches: (versionId: number) => boolean, current: () => boolean, gestureTabId?: number) {
    try {
      const worker = [...state.workers.values()].find((candidate) => this.workerId(candidate) === id) ??
        await session.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`);
      // When Chromium restarts the worker, let its listeners register for the new version.
      for (const wait of [0, 30, 90, 200]) {
        if (wait) await delay(wait);
        if (!current() || this.sessions.get(session) !== state || !this.canReceiveBrowserEvent(session, id, event) ||
          this.workerId(worker) !== id || state.workers.get(worker.versionId) !== worker) return false;
        if (!matches(worker.versionId)) continue;
        const proof = gestureTabId === undefined ? undefined : randomUUID();
        if (gestureTabId !== undefined && proof) {
          state.commandGestures.set(worker.versionId, { id, tabId: gestureTabId, until: Date.now() + 1500, proof });
        }
        worker.send(browserEvents, event, args, proof);
        return true;
      }
    } catch { /* The worker can stop or unload before receiving the event. */ }
    return false;
  }

  emitDebugger(session: Session, id: string, event: 'onEvent' | 'onDetach', args: unknown[]) {
    const state = this.sessions.get(session);
    if (!state || !this.running(session, id) || !this.options.isApproved(session, id, 'debugger')) return;
    for (const worker of state.workers.values()) {
      if (this.workerId(worker) === id) {
        try { worker.send(auxiliaryEvents, event, args); } catch { /* The worker has stopped. */ }
      }
    }
    for (const [frame, source] of state.frames) {
      if (source.id === id && source.contents.session === session && !frame.detached && !frame.isDestroyed() &&
        originId(frame.origin) === id && (this.options.tabFor(source.contents) || this.options.ownsFrame?.(source.contents, session, id))) {
        try { frame.send(auxiliaryEvents, event, args); } catch { /* The frame has closed. */ }
      }
    }
  }
}
