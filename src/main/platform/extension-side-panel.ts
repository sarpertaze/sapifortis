import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { WebContentsView } from 'electron';
import type { BaseWindow, Extension, Rectangle, Session, WebContents } from 'electron';
import { keepEmbeddedContentClickable } from './window-caption';
import { extensionSize, minimumExtensionArea, paneGutter } from '../../shared/pane-layout';

export interface SidePanelWindow {
  window: BaseWindow;
  profileId: string;
  session: Session;
  activeTabId?: number;
  privateMode?: boolean;
}

interface SidePanelHost {
  running(profileId: string, session: Session, id: string): boolean;
  resolveTab(session: Session, tabId: number): SidePanelWindow | undefined;
  resolveWindow(session: Session, windowId: number): SidePanelWindow | undefined;
  onChange(windowId: number): void;
  onView?(owner: SidePanelWindow, contents: WebContents): void;
  onEvent?(owner: SidePanelWindow, extensionId: string, event: SidePanelEvent, info: SidePanelEventInfo, origin: SidePanelEventOrigin): void;
}

export type SidePanelEvent = 'onOpened' | 'onClosed';
export type SidePanelEventOrigin = 'chrome' | 'extension';
export interface SidePanelEventInfo { windowId: number; path: string; tabId?: number }

export interface SidePanelCaller {
  extensionId: string;
  owner: SidePanelWindow;
  userGesture: boolean;
}

interface PanelOptions { path?: string; enabled: boolean }
interface ExtensionPanels {
  global: PanelOptions;
  tabs: Map<number, Partial<PanelOptions>>;
  openOnClick: boolean;
}
interface PanelSelection { extensionId: string; tabId?: number; path: string }
interface PanelView { selection: PanelSelection; view: WebContentsView; ready: boolean }
interface WindowPanels {
  owner: SidePanelWindow;
  global?: string;
  tabs: Map<number, string>;
  hiddenTabs: Set<number>;
  views: Map<string, PanelView>;
  visible?: PanelView;
}

const idPattern = /^[a-p]{32}$/;

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid side panel options.');
  return value as Record<string, unknown>;
}

function optionalId(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('Expected a live browser tab or window ID.');
  }
  return value;
}

function localPanelPath(extension: Extension, value: unknown): string {
  if (typeof value !== 'string' || value.length > 1024) throw new Error('Expected an extension-local HTML path.');
  const parts = value.split('/');
  if (!/\.html?$/i.test(parts.at(-1) ?? '') || parts.some((part) =>
    !part || part === '.' || part === '..' || /[\\:?#%\u0000-\u001f\u007f]/u.test(part) || /[. ]$/u.test(part))) {
    throw new Error('Expected an extension-local HTML path.');
  }
  try {
    const root = realpathSync(extension.path);
    const candidate = realpathSync(resolve(root, ...parts));
    const scoped = relative(root, candidate);
    if (!scoped || isAbsolute(scoped) || scoped === '..' || scoped.startsWith(`..${sep}`) || !statSync(candidate).isFile()) {
      throw new Error('Invalid resource.');
    }
  } catch {
    throw new Error('The requested side panel HTML file is outside the approved package or does not exist.');
  }
  return value;
}

function panelUrl(id: string, path: string) {
  return `chrome-extension://${id}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

function viewKey(extensionId: string, tabId?: number) {
  return `${extensionId}:${tabId ?? 'window'}`;
}

export class ExtensionSidePanels {
  private readonly sessions = new Map<Session, Map<string, ExtensionPanels>>();
  private readonly windows = new Map<number, WindowPanels>();

  constructor(private readonly host: SidePanelHost) {}

  private extension(owner: SidePanelWindow, id: string): Extension {
    if (!idPattern.test(id) || owner.privateMode || !owner.session.isPersistent() || owner.window.isDestroyed() ||
      !this.host.running(owner.profileId, owner.session, id)) throw new Error('The extension is not active in this browser profile.');
    const extension = owner.session.extensions.getExtension(id);
    if (!extension || extension.manifest.manifest_version !== 3 ||
      !Array.isArray(extension.manifest.permissions) || !extension.manifest.permissions.includes('sidePanel')) {
      throw new Error('The extension has no approved sidePanel permission.');
    }
    return extension;
  }

  private config(owner: SidePanelWindow, extension: Extension) {
    let extensions = this.sessions.get(owner.session);
    if (!extensions) this.sessions.set(owner.session, extensions = new Map());
    let config = extensions.get(extension.id);
    if (!config) {
      const raw: unknown = extension.manifest.side_panel;
      const path = raw === undefined ? undefined : fields(raw).default_path;
      config = { global: { enabled: true, path: path === undefined ? undefined : localPanelPath(extension, path) },
        tabs: new Map(), openOnClick: false };
      extensions.set(extension.id, config);
    }
    return config;
  }

  private windowState(owner: SidePanelWindow) {
    let panels = this.windows.get(owner.window.id);
    if (panels && (panels.owner.session !== owner.session || panels.owner.profileId !== owner.profileId)) {
      this.forgetWindow(owner.window.id);
      panels = undefined;
    }
    if (!panels) this.windows.set(owner.window.id, panels = { owner, tabs: new Map(), hiddenTabs: new Set(), views: new Map() });
    panels.owner = owner;
    return panels;
  }

  private target(owner: SidePanelWindow, tabId?: number, windowId?: number) {
    const target = tabId !== undefined ? this.host.resolveTab(owner.session, tabId) :
      windowId !== undefined ? this.host.resolveWindow(owner.session, windowId) : owner;
    if (!target || target.privateMode || target.session !== owner.session || target.profileId !== owner.profileId ||
      target.window.isDestroyed() || (windowId !== undefined && windowId !== target.window.id)) {
      throw new Error('The requested tab or window is outside the extension’s current profile.');
    }
    return target;
  }

  invoke(caller: SidePanelCaller, method: string, args: unknown[] = []): unknown {
    const { owner, extensionId } = caller;
    const extension = this.extension(owner, extensionId);
    const config = this.config(owner, extension);
    if (method === 'getPanelBehavior') return { openPanelOnActionClick: config.openOnClick };
    const options = fields(args[0] ?? (method === 'getOptions' ? {} : undefined));
    if (method === 'setPanelBehavior') {
      if (options.openPanelOnActionClick === undefined) return;
      if (typeof options.openPanelOnActionClick !== 'boolean') throw new Error('Expected a side panel action setting.');
      config.openOnClick = options.openPanelOnActionClick;
      return;
    }
    const tabId = optionalId(options.tabId);
    if (method === 'open' || method === 'close') {
      if (method === 'open' && !caller.userGesture) throw new Error('Opening an extension side panel requires a current user gesture.');
      const windowId = optionalId(options.windowId);
      if (tabId === undefined && windowId === undefined) throw new Error('Provide a browser tab or window ID.');
      const target = this.target(owner, tabId, windowId);
      if (method === 'close') {
        this.close(target, extensionId, config, tabId);
        return;
      }
      // A gesture in one window or an identified tab cannot open another window or background tab.
      if (target.window.id !== owner.window.id || (tabId !== undefined && tabId !== owner.activeTabId)) {
        throw new Error('The side panel gesture belongs to another browser tab or window.');
      }
      this.open(target, extension, config, tabId);
      return;
    }
    if (tabId !== undefined) this.target(owner, tabId);
    if (method === 'getOptions') {
      const settings = { ...config.global, ...(tabId === undefined ? {} : config.tabs.get(tabId)) };
      return { enabled: settings.enabled, ...(settings.path === undefined ? {} : { path: settings.path }),
        ...(tabId === undefined ? {} : { tabId }) };
    }
    if (method === 'setOptions') {
      const change: Partial<PanelOptions> = {};
      if (options.path !== undefined) change.path = localPanelPath(extension, options.path);
      if (options.enabled !== undefined) {
        if (typeof options.enabled !== 'boolean') throw new Error('Expected a side panel enabled setting.');
        change.enabled = options.enabled;
      }
      if (!Object.keys(change).length) return;
      if (tabId === undefined) Object.assign(config.global, change);
      else config.tabs.set(tabId, { ...config.tabs.get(tabId), ...change });
      this.refresh(owner.session, extensionId);
      return;
    }
    throw new Error('This side panel API method is not implemented.');
  }

  private open(owner: SidePanelWindow, extension: Extension, config: ExtensionPanels, tabId?: number) {
    const tabConfig = tabId === undefined ? undefined : config.tabs.get(tabId);
    const effective = { ...config.global, ...tabConfig };
    if (!effective.enabled || !effective.path) throw new Error('No enabled extension side panel is configured for this tab or window.');
    localPanelPath(extension, effective.path);
    const panels = this.windowState(owner);
    const previous = this.selection(owner, panels);
    if (tabId !== undefined) panels.hiddenTabs.delete(tabId);
    if (tabConfig && tabId !== undefined) panels.tabs.set(tabId, extension.id);
    else {
      panels.global = extension.id;
      panels.hiddenTabs.clear();
      if (tabId !== undefined) panels.tabs.delete(tabId);
    }
    this.host.onChange(owner.window.id);
    const next = this.selection(owner, panels);
    if (previous?.extensionId !== next?.extensionId || previous?.path !== next?.path || previous?.tabId !== next?.tabId) {
      if (previous) this.emit(owner, 'onClosed', previous);
      if (next) this.emit(owner, 'onOpened', next);
    }
  }

  opensOnAction(session: Session, id: string) {
    return this.sessions.get(session)?.get(id)?.openOnClick === true;
  }

  openFromChrome(owner: SidePanelWindow, id: string) {
    const extension = this.extension(owner, id);
    this.open(owner, extension, this.config(owner, extension), owner.activeTabId);
  }

  actionClick(owner: SidePanelWindow, id: string): boolean {
    const extension = owner.session.extensions.getExtension(id);
    if (!extension || !Object.hasOwn(extension.manifest, 'action') ||
      !this.opensOnAction(owner.session, id)) return false;
    if (this.state(owner)?.extensionId === id) this.closeFromChrome(owner);
    else this.openFromChrome(owner, id);
    return true;
  }

  closeFromChrome(owner: SidePanelWindow) {
    const panels = this.windows.get(owner.window.id);
    const selection = this.selection(owner, panels);
    if (!panels || !selection) return;
    this.closeSelection(panels, selection.extensionId, selection.tabId, owner.activeTabId, 'chrome');
  }

  private close(owner: SidePanelWindow, id: string, config: ExtensionPanels, tabId?: number) {
    const override = tabId === undefined ? undefined : config.tabs.get(tabId);
    const options = { ...config.global, ...override };
    if (!options.enabled || !options.path || (tabId !== undefined && !override)) {
      throw new Error(tabId === undefined ? 'No enabled window side panel is configured.' :
        'No enabled tab-specific side panel is configured. Use windowId for a window side panel.');
    }
    const panels = this.windows.get(owner.window.id);
    const selected = tabId === undefined ? panels?.global : panels?.tabs.get(tabId);
    if (!panels || panels.owner.session !== owner.session || panels.owner.profileId !== owner.profileId || selected !== id) return;
    this.closeSelection(panels, id, tabId, owner.activeTabId);
  }

  private closeSelection(panels: WindowPanels, id: string, tabId: number | undefined, activeTabId?: number,
      origin: SidePanelEventOrigin = 'extension') {
    const key = viewKey(id, tabId);
    const config = this.sessions.get(panels.owner.session)?.get(id);
    const scopedConfig = tabId === undefined ? undefined : config?.tabs.get(tabId);
    const path = panels.views.get(key)?.selection.path ?? scopedConfig?.path ?? config?.global.path;
    this.dropView(panels, key);
    if (tabId === undefined) panels.global = undefined;
    else {
      panels.tabs.delete(tabId);
      if (tabId === activeTabId) panels.hiddenTabs.add(tabId);
    }
    this.host.onChange(panels.owner.window.id);
    if (path) this.emit(panels.owner, 'onClosed', { extensionId: id, tabId, path }, origin);
  }

  private emit(owner: SidePanelWindow, event: SidePanelEvent, selection: PanelSelection, origin: SidePanelEventOrigin = 'extension') {
    this.host.onEvent?.(owner, selection.extensionId, event, { windowId: owner.window.id, path: selection.path,
      ...(selection.tabId === undefined ? {} : { tabId: selection.tabId }) }, origin);
  }

  private selection(owner: SidePanelWindow, panels?: WindowPanels): PanelSelection | undefined {
    if (!panels || owner.privateMode || panels.owner.session !== owner.session ||
      panels.owner.profileId !== owner.profileId) return;
    const active = owner.activeTabId;
    if (active !== undefined && panels.hiddenTabs.has(active)) return;
    const explicit = active === undefined ? undefined : panels.tabs.get(active);
    const extensionId = explicit ?? panels.global;
    if (!extensionId || !this.host.running(owner.profileId, owner.session, extensionId)) return;
    const config = this.sessions.get(owner.session)?.get(extensionId);
    if (!config) return;
    const override = active === undefined ? undefined : config.tabs.get(active);
    const enabled = override?.enabled ?? config.global.enabled;
    const path = explicit ? override?.path ?? config.global.path : config.global.path;
    if (enabled && path) return { extensionId, tabId: explicit ? active : undefined, path };
  }

  state(owner: SidePanelWindow) {
    const panels = this.windows.get(owner.window.id);
    const selection = this.selection(owner, panels);
    if (!selection) return;
    return { ...selection, name: owner.session.extensions.getExtension(selection.extensionId)?.name ?? 'Extension',
      visible: panels?.visible?.view.getVisible() ?? false };
  }

  documentReady(owner: SidePanelWindow, id: string) {
    const panels = this.windows.get(owner.window.id);
    const selected = this.selection(owner, panels);
    const panel = panels?.visible;
    return selected?.extensionId === id && panel?.selection.extensionId === id &&
      panel.selection.tabId === selected.tabId && panel.selection.path === selected.path &&
      panel.ready && panel.view.getVisible() && !panel.view.webContents.isDestroyed();
  }

  layout(owner: SidePanelWindow, viewport: Rectangle, canShow: boolean, preferred?: number, split = false): Rectangle {
    const stored = this.windows.get(owner.window.id);
    if (!stored) return viewport;
    const panels = this.windowState(owner);
    const selection = canShow && viewport.width >= minimumExtensionArea && viewport.height > 0 ?
      this.selection(owner, panels) : undefined;
    const next = selection ? this.panel(panels, selection) : undefined;
    if (panels.visible !== next) panels.visible?.view.setVisible(false);
    panels.visible = next;
    if (!next) return viewport;
    const width = extensionSize(viewport.width, preferred, split).value;
    const remaining = viewport.width - width - paneGutter;
    next.view.setBounds({ ...viewport, x: viewport.x + remaining + paneGutter, width });
    next.view.setVisible(true);
    return { ...viewport, width: remaining };
  }

  private panel(panels: WindowPanels, selection: PanelSelection): PanelView | undefined {
    const key = viewKey(selection.extensionId, selection.tabId);
    const existing = panels.views.get(key);
    if (existing?.selection.path === selection.path && !existing.view.webContents.isDestroyed()) return existing;
    this.dropView(panels, key);
    const { owner } = panels;
    let extension: Extension;
    try {
      extension = this.extension(owner, selection.extensionId);
      localPanelPath(extension, selection.path);
    } catch { return; }
    const view = new WebContentsView({ webPreferences: { session: owner.session, sandbox: true, contextIsolation: true,
      nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
      webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
      disableHtmlFullscreenWindowResize: true } });
    const contents = view.webContents;
    keepEmbeddedContentClickable(contents);
    const panel = { selection, view, ready: false };
    panels.views.set(key, panel);
    view.setVisible(false);
    owner.window.contentView.addChildView(view);
    const canNavigate = (url: string) => {
      try {
        const address = new URL(url);
        if (address.protocol !== 'chrome-extension:' || address.hostname !== extension.id ||
          address.username || address.password || address.port ||
          !this.host.running(owner.profileId, owner.session, extension.id)) return false;
        localPanelPath(extension, decodeURIComponent(address.pathname.slice(1)));
        return true;
      } catch { return false; }
    };
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => { if (!canNavigate(event.url)) event.preventDefault(); });
    contents.on('will-redirect', (event) => { if (event.isMainFrame && !canNavigate(event.url)) event.preventDefault(); });
    contents.on('content-bounds-updated', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    const failed = () => {
      if (panels.views.get(key) !== panel) return;
      this.dropView(panels, key);
      if (selection.tabId === undefined && panels.global === selection.extensionId) panels.global = undefined;
      if (selection.tabId !== undefined && panels.tabs.get(selection.tabId) === selection.extensionId) {
        panels.tabs.delete(selection.tabId);
      }
      if (!owner.window.isDestroyed()) this.host.onChange(owner.window.id);
    };
    contents.on('render-process-gone', failed);
    contents.on('destroyed', failed);
    contents.on('dom-ready', () => { panel.ready = canNavigate(contents.getURL()); });
    this.host.onView?.(owner, contents);
    void contents.loadURL(panelUrl(extension.id, selection.path)).catch(failed);
    return panel;
  }

  private dropView(panels: WindowPanels, key: string) {
    const panel = panels.views.get(key);
    if (!panel) return;
    panels.views.delete(key);
    if (panels.visible === panel) panels.visible = undefined;
    const { window } = panels.owner;
    if (!window.isDestroyed()) window.contentView.removeChildView(panel.view);
    if (!panel.view.webContents.isDestroyed()) panel.view.webContents.close({ waitForBeforeUnload: false });
  }

  private refresh(session: Session, id: string) {
    const config = this.sessions.get(session)?.get(id);
    if (!config) return;
    for (const [windowId, panels] of this.windows) {
      if (panels.owner.session !== session) continue;
      for (const [key, { selection }] of panels.views) {
        if (selection.extensionId !== id) continue;
        const options = { ...config.global, ...(selection.tabId === undefined ? {} : config.tabs.get(selection.tabId)) };
        if (!options.enabled || options.path !== selection.path) this.dropView(panels, key);
      }
      this.host.onChange(windowId);
    }
  }

  forgetTab(session: Session, tabId: number) {
    for (const config of this.sessions.get(session)?.values() ?? []) config.tabs.delete(tabId);
    for (const panels of this.windows.values()) {
      if (panels.owner.session !== session) continue;
      panels.tabs.delete(tabId);
      panels.hiddenTabs.delete(tabId);
      for (const [key, { selection }] of panels.views) if (selection.tabId === tabId) this.dropView(panels, key);
    }
  }

  forgetWindow(windowId: number) {
    const panels = this.windows.get(windowId);
    if (!panels) return;
    this.windows.delete(windowId);
    for (const key of panels.views.keys()) this.dropView(panels, key);
  }

  revoke(profileId: string, session: Session, id: string) {
    this.sessions.get(session)?.delete(id);
    for (const [windowId, panels] of this.windows) {
      if (panels.owner.session !== session || panels.owner.profileId !== profileId) continue;
      if (panels.global === id) panels.global = undefined;
      for (const [tabId, selected] of panels.tabs) if (selected === id) panels.tabs.delete(tabId);
      for (const [key, { selection }] of panels.views) if (selection.extensionId === id) this.dropView(panels, key);
      this.host.onChange(windowId);
    }
  }

  dispose() {
    for (const windowId of this.windows.keys()) this.forgetWindow(windowId);
    this.sessions.clear();
  }
}
