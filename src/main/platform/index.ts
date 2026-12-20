import { PageZoom, zoomKey } from './page-zoom';
import { pageMenu } from './page-menu';
import { dialogLocale, dialogText } from './dialog-copy';
import { collectGroups, moveTab, setMembership, styleTabs } from './tab-groups';
import { browserShortcut } from '../../shared/shortcuts';
import type { PopupHost } from '../services/credential-popup';
import { app, dialog, net, shell, webContents } from 'electron';
import { localDocument, localHtml, localScheme } from './local-html';
import { AutomaticTabPerformance, processMemory } from './tab-performance';
import { confirmPdfClose, setPdfDirty } from '../documents';
import { deviceTest } from './device-test';
import { bindMeetingScreen } from './meeting-screen';
import { meetingMini, meetingSite } from './meeting-mini';
import { siteIcon } from './site-icon';
import { checkMeetingDevices, freshAccess, requestAccess, type Access } from './media-access';
import { cleanLink, kinds, permissions, unusualHost, verdict, type Permission } from './security-policy';
import { Protection, totals } from './protection';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { profileColors, type ProfileColor } from '../../shared/bridge';
import { minimumExtensionArea, minimumSplitArea, paneGutter, splitSize } from '../../shared/pane-layout';
import { appDialogs } from './app-dialog';
import { BaseWindow, BrowserWindow, clipboard, Menu, screen, session, webFrameMain, WebContentsView } from 'electron';
import type { DownloadItem, Input, OnBeforeRequestListenerDetails, Rectangle, Session,
  WebContents, WebFrameMain, WebPreferences, WindowOpenHandlerResponse } from 'electron';
import { ExtensionHub } from './extension-hub';
import { ExtensionContextMenu, matchExtensionUrl } from './extension-context-menu';
import type { CompatCaller, CompatSidePanelPortSender } from './extension-context-menu';
import { ExtensionSidePanels } from './extension-side-panel';
import type { SidePanelWindow } from './extension-side-panel';
import { ExtensionDebugger } from './extension-debugger';
import { addressDestination, httpUrl, httpsDecision, sessionNavigationUrl, webStoreListing } from './policy';
import type { HttpsMode, SearchProvider } from './policy';
import { readArticle } from './reader';
import { safePage, SessionRecovery, type RecoveryEntry } from './recovery';
import type { SyncRow } from '../../shared/cloud-sync';
import { PlatformState } from './state-db';
import { keepEmbeddedContentClickable, windowCaptionOptions } from './window-caption';
import { addWorkspace, blankTab, dbWorkspaces, fields, integer, labelValue, loadArrangement, maxClosed, sharedProfile,
  maxTabs, optionalBool, requestFields, storedTab, windowBounds } from './workspaces';
import type { Arrangement, StoredTab, Workspace } from './workspaces';

export interface BrowserContext {
  profileId: string;
  localAiRestricted?: boolean;
  localeProfileId?: string;
  privateMode: boolean;
  window: BaseWindow;
  session: Session;
  activeContents?: WebContents;
}

interface Visit {
  profileId: string;
  url: string;
  title: string;
  privateMode: boolean;
}

export interface PlatformOptions {
  onAgentBoundary?(shell:WebContents):void;
  onLastProfileWindow?(profile:string,tabs:{url:string;title:string}[]):void;
  dataRoot: string;
  preloadPath: string;
  dropPreloadPath?: string;
  credentialPreloadPath?: string;
  watchCredentials?(contents: WebContents, context: () => BrowserContext, hint: (value: string) => void, host: PopupHost): () => void;
  extensionPreloadPath: string;
  shellUrl: string;
  hiddenTestWindow?: boolean;
  locale?(profileId: string): Promise<string>;
  notify(sender: WebContents, channel: string, value: unknown): void;
  onVisit?(visit: Visit): void | Promise<void>;
  initializeProfile?(profileId: string, sourceProfileId: string): Promise<void>;
  configureSession?(session: Session, context: BrowserContext): void;
  shouldBlockRequest?(details: OnBeforeRequestListenerDetails, context: BrowserContext): boolean;
  onDownload?(context: BrowserContext, payload: { url: string }): unknown;
  extensionLibrary?(context: BrowserContext, method: string, args: unknown[]): unknown;
}

interface Tab extends StoredTab {
  miniDismissed?: boolean;
  dismissCredentials?: () => void;
  homeSourceId?: string;
  closeVetoUntil?: number;
  parked?: boolean;
  playing?: boolean;
  access?: Access;
  pausedMediaOrigin?: string;
  isolated?: string;
  temporarySound?: boolean;
  blocked?: number;
  domains?: Set<string>;
  embedded?: Set<string>;
  cookiePass?: { top:string; embedded:string; until:number };
  counterTimer?: NodeJS.Timeout;
  pauseTimer?: NodeJS.Timeout;
  pause?: {origin:string; until:number};
  view?: WebContentsView;
  favicon?: string;
  error?: string;
  extensionId?: string;
  lastFind?: string;
  findRequest?: number;
  findResult?: { activeMatchOrdinal: number; matches: number };
  crashed?: boolean;
  secureUpgrade?: boolean;
}

interface LiveArrangement extends Arrangement {
  tabs: Tab[];
  splitId?: string;
}

interface BrowserOwner {
  mini?: { tab: Tab; win:BrowserWindow; dispose():void };
  miniTimer?: NodeJS.Timeout;
  agentSelection?:number;
  panelRequest?:number;
  window: BaseWindow;
  windowId: number;
  shell: WebContentsView;
  session: Session;
  profileId: string;
  localeProfileId?: string;
  privateMode: boolean;
  guestMode: boolean;
  primary: boolean;
  workspaceId: string;
  recoveryEnabled: boolean;
  parked: Map<string, LiveArrangement>;
  tabs: Tab[];
  recent: StoredTab[];
  activeId: string;
  splitId?: string;
  vertical: boolean;
  viewport: Rectangle;
  extensionWidth?: number;
  splitRatio?: number;
  overlay: boolean;
  fullscreenId?: string;
  popups: Map<number, { window: BrowserWindow; openerId: string }>;
  switching: boolean;
  closed: boolean;
}

interface WebsiteOwner { owner: BrowserOwner; tab?: Tab; contents: WebContents; sidePanel?: true }
interface ProfilePolicy { mode: HttpsMode; exceptionOrigins: Set<string>; search: SearchProvider }
interface WindowRequest { privateMode?: boolean; guestMode?: boolean; url?: string; reuse?: boolean; workspaceId?: string; empty?: boolean }

const zeroViewport = { x: 0, y: 0, width: 0, height: 0 };
const maxParkedPages = 12;
const colours = { browser: '#1c1635', page: '#ffffff' };

function matchesTabTitle(pattern: string, title: string) {
  let patternIndex = 0;
  let titleIndex = 0;
  let wildcard = -1;
  let nextTitleIndex = 0;
  while (titleIndex < title.length) {
    const character = pattern[patternIndex];
    if (character === '*') {
      wildcard = patternIndex++;
      nextTitleIndex = titleIndex;
    } else if (character === '?' || character === title[titleIndex]) {
      patternIndex++;
      titleIndex++;
    } else if (wildcard >= 0) {
      patternIndex = wildcard + 1;
      titleIndex = ++nextTitleIndex;
    } else {
      return false;
    }
  }
  return /^\**$/u.test(pattern.slice(patternIndex));
}
const defaultPolicy = (): ProfilePolicy => ({ mode: 'prefer', exceptionOrigins: new Set(), search: 'google' });
const closeContents = (contents: WebContents) => {
  if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
};

function liveContents(tab: Tab) {
  const page = tab.view?.webContents;
  return page && !page.isDestroyed() ? page : undefined;
}

function remotePreferences(session: Session): WebPreferences {
  return { session, sandbox: true, contextIsolation: true, nodeIntegration: false,
    nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true,
    allowRunningInsecureContent: false, webviewTag: false };
}

export function createPlatform(options: PlatformOptions) {
  const platform = new BrowserPlatform(options);
  return {
    openWindow: (request?: WindowRequest) => platform.openWindow(request),
    handle: (sender: WebContents, action: string, payload?: unknown) => platform.handle(sender, action, payload),
    owns: (sender: WebContents) => platform.owns(sender),
    context: (sender: WebContents) => platform.context(sender),
    agentView: (sender:WebContents) => platform.agentView(sender),
    agentWindowProfile: (id:number) => platform.agentWindowProfile(id),
    zoomRows: (profile:string) => platform.pageZoom.rows(profile),
    setZoomRows: platform.setZoomRows.bind(platform),
    syncTabs: (profile:string) => platform.syncTabs(profile),
    profileSessions: (profile:string)=>platform.profileSessions(profile),
    restoreSessions: platform.restoreSessions.bind(platform),
    inventory: (profile:string)=>platform.inventory(profile),
    agentPage: (sender:WebContents) => platform.agentPage(sender),
    dispose: () => platform.dispose(),
  };
}

class BrowserPlatform {
  private readonly protection: Protection;
  private readonly db: PlatformState;
  readonly pageZoom: PageZoom;
  private readonly recovery: SessionRecovery;
  private readonly performance: AutomaticTabPerformance;
  private readonly extensions: ExtensionHub;
  private readonly extensionMenus: ExtensionContextMenu;
  private readonly sidePanels: ExtensionSidePanels;
  private readonly extensionDebugger: ExtensionDebugger;
  private readonly windows = new Map<number, BrowserOwner>();
  // The extra address lives only as long as its sanitized recent entry in this session.
  private readonly reopenUrls = new WeakMap<StoredTab, string>();
  private readonly closingTabs = new WeakSet<Tab>();
  private readonly sites = new Map<number, WebsiteOwner>();
  private readonly sessions = new Map<string, Promise<void>>();
  private readonly sessionDownloadListeners = new Map<
    Session,
    (event: Electron.Event, item: DownloadItem, contents: WebContents) => void
  >();
  private readonly focusedExtensionWindows = new Map<Session, number>();
  private readonly extensionDocuments = new WeakMap<WebFrameMain, string>();
  private readonly policies = new Map<string, ProfilePolicy>();
  private workspaces: Workspace[];
  private lastWorkspace: string;
  private disposed = false;
  private nextExtensionDownloadId = 1;

  constructor(private readonly options: PlatformOptions) {
    this.db = new PlatformState(options.dataRoot);
    this.pageZoom = new PageZoom(this.db);
    this.recovery = new SessionRecovery(this.db);
    this.protection = new Protection(this.db, options.dataRoot);
    try {
      this.workspaces = dbWorkspaces(this.db);
      const active = this.db.get('active-workspace');
      this.lastWorkspace = this.workspaces.find((entry) => entry.id === active)?.id ?? this.workspaces[0].id;
      this.extensions = new ExtensionHub(
        options.dataRoot,
        this.db,
        (profileId, id) => this.revokeExtension(profileId, id),
        (partition, id, previousVersion) => this.extensionMenus.dispatchInstalled(partition, id, previousVersion),
      );
      this.sidePanels = new ExtensionSidePanels({
        running: (profileId, partition, id) => Boolean(this.extensions.runtimeManifest(profileId, partition, id)),
        onEvent: (panel, id, event, info, origin) =>
          this.extensionMenus.emitSidePanel(panel.session, id, event, info, origin),
        resolveTab: (partition, tabId) => {
          const site = this.sites.get(tabId);
          return site?.tab &&
            !site.tab.parked &&
            site.owner.session === partition &&
            site.contents.session === partition &&
            !site.owner.closed &&
            !site.owner.switching
            ? this.sidePanelWindow(site.owner)
            : undefined;
        },
        resolveWindow: (partition, id) => {
          const owner = this.browserWindow(id);
          return owner?.session === partition && !owner.switching ? this.sidePanelWindow(owner) : undefined;
        },
        onView: (panel, contents) => {
          const owner = this.browserWindow(panel.window.id);
          if (!owner || owner.session !== panel.session) return;
          this.sites.set(contents.id, { owner, contents, sidePanel: true });
          const id = contents.id;
          contents.once('destroyed', () => this.sites.delete(id));
        },
        onChange: (id) => {
          const owner = this.browserWindow(id);
          if (!owner) return;
          this.layout(owner);
          this.update(owner);
        },
      });
      this.extensionDebugger = new ExtensionDebugger({
        access: caller => {
          const profile = this.extensionProfile(caller.session);
          return profile ? this.extensions.debuggerAccess(profile, caller.session, caller.extensionId) : undefined;
        },
        remember: (caller, origin, mode) => {
          const profile = this.extensionProfile(caller.session);
          if (!profile) throw new Error('No active extension profile.');
          this.extensions.setDebuggerAccess(profile, caller.session, caller.extensionId, origin, mode);
        },
        locale: caller => {
          const profile = this.extensionProfile(caller.session);
          return profile && this.options.locale ? this.options.locale(profile) : Promise.resolve('en-US');
        },
        approved: (caller) =>
          Boolean(this.extensionManifest(caller.session, caller.extensionId)?.permissions.includes('debugger')),
        target: (caller, tabId) => {
          const source = caller.contents && this.sites.get(caller.contents.id);
          const owner =
            tabId === undefined ? (source?.owner ?? this.sessionWindow(caller.session)) : this.sites.get(tabId)?.owner;
          if (
            !owner ||
            source?.tab?.parked ||
            owner.closed ||
            owner.switching ||
            owner.privateMode ||
            owner.session !== caller.session ||
            (source && source.owner !== owner)
          )
            return;
          const tab = owner.tabs.find((item) =>
            tabId === undefined ? item.id === owner.activeId : item.view?.webContents?.id === tabId,
          );
          const contents = tab?.view?.webContents;
          if (
            !tab ||
            tab.isolated ||
            !contents ||
            contents.isDestroyed() ||
            tab.extensionId ||
            !httpUrl(contents.getURL())
          )
            return;
          return { contents, window: owner.window, active: owner.activeId === tab.id,
            navigate: (url:string) => this.navigate(owner,url), fixture: this.options.hiddenTestWindow };
        },
        event: (caller, name, args) => this.extensionMenus.emitDebugger(caller.session, caller.extensionId, name, args),
      });
      this.extensionMenus = new ExtensionContextMenu({
        preloadPath: options.extensionPreloadPath,
        isRunning: (partition, id) => Boolean(this.extensionManifest(partition, id)),
        isApproved: (partition, id, api) => Boolean(this.extensionManifest(partition, id)?.permissions.includes(api)),
        canReadTab: (partition, id, url) => this.extensionCanReadTab(partition, id, url),
        tabs: (caller, method, args) => this.extensionTabs(caller, method, args),
        sidePanelPortSender: (caller, sender) => this.extensionSidePanelPortSender(caller, sender),
        window: (caller, method, args) => this.extensionWindow(caller, method, args),
        navigation: (caller, method, args) => this.extensionNavigation(caller, method, args),
        loadItems: (partition, id) => {
          const profile = this.extensionProfile(partition);
          return profile && this.extensions.loadMenus(profile, partition, id);
        },
        saveItems: (partition, id, items) => {
          const profile = this.extensionProfile(partition);
          if (!profile) throw new Error('The extension menu profile is unavailable.');
          this.extensions.saveMenus(profile, partition, id, items);
        },
        ownsFrame: (contents, partition, id) => {
          const site = this.sites.get(contents.id);
          return Boolean(
            site?.sidePanel &&
              site.contents === contents &&
              site.owner.session === partition &&
              !site.owner.closed &&
              !site.owner.switching &&
              this.sidePanels.state(this.sidePanelWindow(site.owner))?.extensionId === id,
          );
        },
        tabFor: (contents) => this.extensionTab(contents),
        sidePanel: (caller, method, args) => {
          const from = caller.gestureTabId ?? caller.contents?.id;
          const source = from === undefined ? undefined : this.sites.get(from);
          const owner = from === undefined ? this.sessionWindow(caller.session) : source?.owner;
          if (!owner || source?.tab?.parked || owner.closed || owner.session !== caller.session || (owner.switching && method === 'open')) {
            throw new Error('No browser window is available in the extension profile.');
          }
          const target = this.sidePanelWindow(owner);
          const userGesture =
            caller.userGesture && (caller.gestureTabId === undefined || caller.gestureTabId === target.activeTabId);
          return this.sidePanels.invoke({ extensionId: caller.extensionId, owner: target, userGesture }, method, args);
        },
        auxiliary: (caller, method, args) => {
          if (method.startsWith('debugger.')) return this.extensionDebugger.invoke(caller, method.slice(9), args);
          const source = caller.contents && this.sites.get(caller.contents.id);
          const owner = source?.owner ?? this.sessionWindow(caller.session);
          if (
            !owner ||
            source?.tab?.parked ||
            owner.closed ||
            owner.privateMode ||
            owner.session !== caller.session ||
            !this.options.extensionLibrary
          ) {
            throw new Error('The extension library is unavailable in this profile.');
          }
          return this.options.extensionLibrary(this.scope(owner), method, args);
        },
        createTab: (caller, payload) => {
          const from = caller.gestureTabId ?? caller.contents?.id;
          const source = from === undefined ? undefined : this.sites.get(from);
          const owner = source?.owner;
          if (
            !caller.userGesture ||
            !owner ||
            owner.closed ||
            owner.switching ||
            owner.privateMode ||
            owner.session !== caller.session ||
            source.tab?.id !== owner.activeId
          ) {
            throw new Error('The extension requires a user action in the current browser profile to open a tab.');
          }
          const values = fields(payload);
          const url = httpUrl(values.url);
          if (!url || (values.windowId !== undefined && values.windowId !== owner.window.id)) {
            throw new Error('The extension may open an HTTP(S) tab in the originating window.');
          }
          const tab = this.createTab(owner, url.href, !optionalBool(values.active ?? true, 'active extension tab'));
          const id = tab.view?.webContents?.id;
          if (id === undefined) throw new Error('The extension tab could not be opened.');
          return {
            id,
            windowId: owner.window.id,
            active: tab.id === owner.activeId,
            index: owner.tabs.indexOf(tab),
            pinned: tab.pinned,
            incognito: false,
            url: url.href,
            title: tab.title,
          };
        },
      });
      this.performance = new AutomaticTabPerformance(this.db, () => this.windows.values(),
        () => processMemory(app.getAppMetrics(), webContents.getAllWebContents()));
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private browserWindow(id: number) {
    return [...this.windows.values()].find(
      (owner) => owner.windowId === id && !owner.closed && !owner.window.isDestroyed(),
    );
  }

  private extensionProfile(partition: Session) {
    return [...this.windows.values()].find(
      (window) => window.session === partition && !window.closed && !window.privateMode,
    )?.profileId;
  }

  private extensionManifest(partition: Session, id: string) {
    const profile = this.extensionProfile(partition);
    return profile ? this.extensions.runtimeManifest(profile, partition, id) : undefined;
  }

  private extensionCanReadTab(partition: Session, id: string, url: string) {
    const manifest = this.extensionManifest(partition, id);
    if (!manifest) return false;
    if (manifest.permissions.includes('tabs')) return true;
    if (url.startsWith(`chrome-extension://${id}/`)) return true;
    return manifest.hostPermissions.some((pattern) => {
      const match = /^(\*|https?):\/\/([^/]+)\//u.exec(pattern);
      return (
        (pattern === '<all_urls>' && Boolean(httpUrl(url))) ||
        Boolean(match && matchExtensionUrl(`${match[1]}://${match[2]}/*`, url))
      );
    });
  }

  private extensionSidePanelPortSender(caller: CompatCaller, sender: CompatSidePanelPortSender) {
    const site = this.sites.get(sender.tabId);
    const requested = httpUrl(sender.url);
    if (
      !site?.sidePanel ||
      site.tab ||
      site.owner.closed ||
      site.owner.switching ||
      site.owner.privateMode ||
      site.owner.session !== caller.session ||
      site.contents.isDestroyed() ||
      site.contents.session !== caller.session ||
      sender.id !== caller.extensionId ||
      requested?.origin !== 'https://chatgpt.com' ||
      sender.origin !== requested.origin ||
      (sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active')
    )
      return false;
    const surfaces = requested.searchParams.getAll('surface');
    if (surfaces.length !== 1 || surfaces[0] !== 'browser_side_chat') return false;
    const selected = this.sidePanels.state(this.sidePanelWindow(site.owner));
    if (!selected?.visible || selected.extensionId !== caller.extensionId) return false;
    try {
      const approved = this.extensions.actionPage(site.owner.profileId, caller.session, caller.extensionId, 'sidebar');
      const parent = site.contents.mainFrame;
      return Boolean(
        approved.launchCommand &&
          parent.url === approved.url &&
          parent.frames.some(
            (frame) =>
              !frame.detached &&
              !frame.isDestroyed() &&
              frame.parent === parent &&
              frame.frameTreeNodeId === sender.frameId &&
              frame.url === sender.url &&
              frame.origin === sender.origin,
          ),
      );
    } catch {
      return false;
    }
  }

  private extensionTab(contents: WebContents) {
    const site = this.sites.get(contents.id);
    const tab = site?.tab;
    if (
      !site ||
      !tab ||
      tab.parked ||
      site.contents !== contents ||
      site.owner.closed ||
      site.owner.switching ||
      site.owner.privateMode ||
      site.owner.session !== contents.session ||
      tab.view?.webContents !== contents ||
      contents.isDestroyed()
    )
      return;
    const { owner } = site;
    const active = owner.activeId === tab.id;
    return {
      id: contents.id,
      windowId: owner.windowId,
      index: owner.tabs.indexOf(tab),
      active,
      highlighted: active,
      pinned: tab.pinned,
      incognito: false,
      discarded: false,
      audible: contents.isCurrentlyAudible(),
      mutedInfo: { muted: contents.isAudioMuted() },
      status: contents.isLoadingMainFrame() ? ('loading' as const) : ('complete' as const),
      url: contents.getURL() || tab.url,
      title: contents.getTitle() || tab.title,
    };
  }

  private sessionWindow(partition: Session) {
    const windows = [...this.windows.values()].filter(
      (owner) => !owner.closed && owner.session === partition && !owner.window.isDestroyed(),
    );
    return windows.find((owner) => owner.window.isFocused()) ?? (windows.length === 1 ? windows[0] : undefined);
  }

  private sidePanelWindow(owner: BrowserOwner): SidePanelWindow {
    return {
      window: owner.window,
      profileId: owner.profileId,
      session: owner.session,
      privateMode: owner.privateMode,
      activeTabId: owner.tabs.find((tab) => tab.id === owner.activeId)?.view?.webContents?.id,
    };
  }

  owns(sender: WebContents) {
    const owner = this.windows.get(sender.id);
    return Boolean(owner && !owner.closed && !sender.isDestroyed() && sender === owner.shell.webContents &&
      sender.getURL() === this.options.shellUrl);
  }

  private owner(sender: WebContents) {
    if (!this.owns(sender)) throw new Error('This browser action requires the owning shell.');
    return this.windows.get(sender.id)!;
  }

  context(sender: WebContents) {
    return this.scope(this.owner(sender));
  }

  agentView(sender:WebContents) {
    const owner=this.owner(sender);
    if (owner.privateMode || owner.guestMode || owner.switching || owner.fullscreenId) throw Error('profile_unavailable');
    const tabs=owner.tabs.flatMap((tab,index)=>{
      if (tab.isolated || tab.extensionId || tab.crashed || tab.parked || (tab.url && !httpUrl(tab.url))) return [];
      return [{identity:tab as object, id:tab.id, index, pinned:tab.pinned, group:tab.group, url:tab.url,
        active:tab.id===owner.activeId, page:tab.view?.webContents, visible:tab.view?.getVisible()??false}];
    });
    if (!tabs.some(tab=>tab.active)) throw Error('profile_unavailable');
    return {tabs,workspace:owner.workspaceId,profile:owner.profileId,selection:owner.agentSelection??0,
      search:this.policy(owner).search, total:owner.tabs.length};
  }

  agentWindowProfile(id:number) {
    const owner=this.browserWindow(id);
    return owner && !owner.privateMode && !owner.closed ? owner.profileId : undefined;
  }

  setZoomRows(profile:string, previous:ReturnType<PageZoom['rows']>, next:ReturnType<PageZoom['rows']>) {
    this.pageZoom.replace(profile,previous,next);
    for (const owner of this.windows.values()) {
      if (owner.closed || owner.switching || owner.profileId !== profile || owner.privateMode) continue;
      for (const tab of owner.tabs) {
        const key = zoomKey(owner,tab);
        if (!key) continue;
        tab.zoom = this.pageZoom.read(key,100);
        liveContents(tab)?.setZoomFactor(tab.zoom/100);
      }
      this.update(owner);
    }
  }

  inventory(profile:string) {return this.extensions.inventory(profile);}

  profileSessions(profile:string):SyncRow[] {
    const result:SyncRow[]=[];
    const workspaces=this.workspaces.filter(w=>w.profileId===profile);
    for(const w of workspaces){
      const tabs=loadArrangement(this.db,w.id).tabs.flatMap(t=>safePage(t)??[]);
      const owners=[...this.windows.values()].filter(o=>!o.closed && !o.privateMode && o.profileId===profile && o.workspaceId===w.id);
      const active=owners.flatMap(o=>o.tabs.flatMap(t=>t.isolated||t.extensionId?[]:safePage(t)??[]));
      result.push({id:'workspace-'+w.id,value:{name:w.label,tabs:(owners.length?active:tabs).slice(0,maxTabs),vertical:owners[0]?.vertical??loadArrangement(this.db,w.id).vertical}});
    }
    for(const item of this.recovery.list(profile).filter(e=>e.kind==='saved')) {
      result.push({id:item.id,value:{name:item.name,tabs:item.tabs,workspace:workspaces.find(w=>w.id===item.workspaceId)?.label,active:item.active,savedAt:item.savedAt}});
    }
    return result;
  }

  restoreSessions(profile:string,rows:SyncRow[],apply:boolean){
    const next=[...this.workspaces];
    const primary=next.find(w=>w.profileId===profile);
    if(!primary) throw Error('invalid');
    const incoming:RecoveryEntry[]=[];
    const changes:[string,unknown][]=[];
    for(const {id,value} of rows){
      const name=labelValue(value.name??value.title??'Sapifortis');
      const source=Array.isArray(value.tabs)?value.tabs:[value];
      if(source.length>maxTabs)throw Error('quota');
      const tabs=source.map(t=>{const p=t&&safePage(t);if(!p)throw Error('invalid'); return p;});
      const workspace=id.startsWith('workspace-');
      const match=next.find(w=>w.profileId===profile && w.label===(workspace?name:value.workspace));
      if(workspace && !match) {
        const w=addWorkspace(next,name,false,profile);
        next.push(w);
        changes.push(['tabs:'+w.id,{tabs:tabs.map(page=>({...blankTab(),...page,title:new URL(page.url).hostname})),recent:[],vertical:value.vertical===true}]);
        continue;
      }
      if(!tabs.length)continue;
      // Active workspaces stay open. Imported pages require an explicit session restore.
      const saved=typeof value.savedAt==='number' && /^[a-f0-9-]{36}$/.test(id);
      if(!saved && this.recovery.list(profile).some(e=>e.kind==='saved' && e.name===name && JSON.stringify(e.tabs)===JSON.stringify(tabs)))continue;
      incoming.push({id:saved?id:randomUUID(),kind:'saved',workspaceId:(match??primary).id,name,tabs,
        active:saved?Number(value.active):0,savedAt:saved?Number(value.savedAt):Date.now()});
    }
    this.recovery.importSaved(profile,incoming,false);
    if(!apply)return;
    if(changes.length){this.db.write([['workspaces',next],...changes]);this.workspaces=next;}
    this.recovery.importSaved(profile,incoming,true);
    for(const o of this.windows.values()) if(!o.closed&&!o.privateMode&&o.profileId===profile)this.update(o);
  }

  syncTabs(profile: string) {
    return [...this.windows.values()].flatMap(owner => {
      if (owner.closed || owner.privateMode || owner.guestMode || owner.switching || owner.profileId !== profile) return [];
      return owner.tabs.flatMap(tab => {
        const target = httpUrl(tab.url);
        if (!target || tab.isolated || tab.extensionId || tab.parked || ['localhost','127.0.0.1','[::1]'].includes(target.hostname)) return [];
        target.search = '';
        target.hash = '';
        return [{url:target.href, title: httpUrl(tab.title) ? target.href : tab.title.slice(0,512)}];
      });
    });
  }

  agentPage(sender:WebContents) {
    const owner=this.owner(sender);
    this.agentView(sender);
    const tab=this.current(owner);
    this.ensureView(owner,tab,true);
    return tab.view?.webContents;
  }

  private scope(owner: BrowserOwner): BrowserContext {
    const { profileId, privateMode, session } = owner;
    return {
      profileId,
      localeProfileId: owner.localeProfileId,
      localAiRestricted: privateMode || !!owner.guestMode || !!owner.switching || !!owner.tabs.find(tab => tab.id === owner.activeId)?.isolated,
      privateMode,
      window: owner.window,
      session,
      get activeContents() {
        if (owner.closed || owner.switching || owner.session !== session || owner.profileId !== profileId)
          return undefined;
        const contents = owner.tabs.find((entry) => entry.id === owner.activeId)?.view?.webContents;
        return contents && !contents.isDestroyed() && contents.session === session ? contents : undefined;
      },
    };
  }

  private current(owner: BrowserOwner, tabId = owner.activeId) {
    const tab = owner.tabs.find((entry) => entry.id === tabId);
    if (!tab) throw new Error('This tab is no longer in the window.');
    return tab;
  }

  private tab(owner: BrowserOwner, id: unknown) {
    if (typeof id !== 'string') throw new Error('Invalid tab identifier.');
    return this.current(owner, id);
  }

  private workspace(id: unknown) {
    const workspace = this.workspaces.find((entry) => entry.id === id);
    if (!workspace) throw new Error('This workspace is unavailable.');
    return workspace;
  }

  private policy(owner: Pick<BrowserOwner, 'profileId' | 'privateMode'>): ProfilePolicy {
    const existing = this.policies.get(owner.profileId);
    if (existing) return existing;
    const defaults = defaultPolicy();
    const raw = owner.privateMode ? undefined : this.db.get(`site:${owner.profileId}`);
    if (raw !== undefined) {
      const { mode, search, exceptionOrigins } = fields(raw);
      if (mode !== 'off' && mode !== 'only' && mode !== 'prefer') throw new Error('Invalid HTTPS policy.');
      if (search !== 'google' && search !== 'bing' && search !== 'duckduckgo' && search !== 'brave') {
        throw new Error('Invalid search provider.');
      }
      if (!Array.isArray(exceptionOrigins) || exceptionOrigins.length > 100 ||
        exceptionOrigins.some((origin) => httpUrl(origin)?.protocol !== 'http:' || httpUrl(origin)?.origin !== origin)) {
        throw new Error('Invalid site exceptions.');
      }
      defaults.mode = mode;
      defaults.search = search;
      defaults.exceptionOrigins = new Set(exceptionOrigins as string[]);
    }
    this.policies.set(owner.profileId, defaults);
    return defaults;
  }

  private storePolicy(owner: BrowserOwner, policy: ProfilePolicy) {
    const result = { mode: policy.mode, search: policy.search, exceptionOrigins: [...policy.exceptionOrigins] };
    if (!owner.privateMode) this.db.set(`site:${owner.profileId}`, result);
    this.policies.set(owner.profileId, policy);
    return result;
  }

  private siteAllowed(site: WebsiteOwner, permission: 'clipboard-sanitized-write' | 'fullscreen',
    requestingOrigin: string, mainFrame: boolean) {
    const { owner, tab, contents } = site;
    const page = httpUrl(contents.getURL());
    if (!tab || owner.activeId !== tab.id || owner.closed || owner.switching || !tab.view?.getVisible() ||
      !mainFrame || !page || page.origin !== requestingOrigin) return false;
    const focused = owner.window.isFocused() && owner.window.isVisible();
    if (permission === 'fullscreen') {
      return focused || Boolean(this.options.hiddenTestWindow && contents.isOffscreen());
    }
    return focused && !owner.privateMode && page.protocol === 'https:';
  }

  private accessTarget(contents: WebContents, origin: string, media = false) {
    const site = this.sites.get(contents.id);
    if (!site?.tab || site.tab.parked || site.tab.extensionId || !origin.startsWith('https://')) return;
    const { owner, tab } = site;
    const access = tab.access;
    if (!access || access.origin !== origin) return;
    const ephemeral = owner.privateMode || !!tab.isolated;
    const id = tab.isolated ?? owner.profileId;
    const profile = this.protection.profile(id, ephemeral);
    const rules = profile.rules[origin] ?? {};
    const revision = access.revision;
    const mini = media && owner.mini?.tab === tab ? owner.mini : undefined;
    const parent = mini?.win ?? owner.window;
    return {
      access,
      parent,
      ephemeral,
      rules,
      locale: () => this.options.locale?.(owner.profileId) ?? Promise.resolve('en-US'),
      valid: (picker?: BrowserWindow) =>
        tab.access === access &&
        access.revision === revision &&
        !owner.closed &&
        !owner.switching &&
        !contents.isDestroyed() &&
        tab.view?.webContents === contents &&
        (mini ? owner.mini === mini : owner.activeId === tab.id && owner.mini?.tab !== tab) &&
        tab.view.getVisible() &&
        !parent.isDestroyed() && parent.isVisible() &&
        (parent.isFocused() || !!(picker && !picker.isDestroyed() && picker.isFocused() &&
          picker.getParentWindow() === parent)) &&
        (media ? !access.navigating && tab.url === contents.getURL() : !contents.isLoadingMainFrame()) &&
        httpUrl(contents.getURL())?.origin === origin,
      save: (keys: Permission[], value: 'allow' | 'block') => {
        const next = profile.rules[origin] ?? {};
        for (const key of keys) next[key] = value;
        profile.rules[origin] = next;
        if (!ephemeral) this.protection.save(id);
        this.update(owner);
      },
      mediaPaused: tab.pausedMediaOrigin === origin,
      update: () => this.update(owner),
    };
  }

  private mediaHandlers(partition: Session) {
    const find = (wc: WebContents, origin: string, permission: string) =>
      wc.session === partition ? this.accessTarget(wc, origin, permission === 'media' || permission === 'speaker-selection') : undefined;
    // Electron 45 shares one permission for legacy desktop sources and the modern picker.
    // Remote pages never get direct desktop access. Only the isolated local
    // meeting controller can capture a display explicitly selected by the user.
    partition.setDisplayMediaRequestHandler((_request, answer) => answer(null));
    const standard = (wc: WebContents | null, permission: string, origin: string, main: boolean) => {
      const site = wc && this.sites.get(wc.id);
      return Boolean(
        site &&
          (permission === 'clipboard-sanitized-write' || permission === 'fullscreen') &&
          this.siteAllowed(site, permission, origin, main),
      );
    };
    partition.setPermissionRequestHandler((wc, permission, answer, details) => {
      const origin = httpUrl(details.requestingUrl)?.origin ?? '';
      if (standard(wc, permission, origin, details.isMainFrame)) return answer(true);
      const target = details.isMainFrame && find(wc, origin, permission);
      if (!target || (!target.access.meetingTask && !target.valid())) return answer(false);
      if (permission === 'display-capture' || (permission === 'media' && target.mediaPaused)) return answer(false);
      if ('securityOrigin' in details && details.securityOrigin && httpUrl(details.securityOrigin)?.origin !== origin)
        return answer(false);
      void requestAccess(target, permission, 'mediaTypes' in details ? details.mediaTypes : undefined).then(
        (ok) => answer(ok && target.valid()),
        () => answer(false),
      );
    });
    partition.setPermissionCheckHandler((wc, permission, origin, details) => {
      const normalizedOrigin = httpUrl(origin)?.origin ?? '';
      if (standard(wc, permission, normalizedOrigin, details.isMainFrame)) return true;
      const target = wc && details.isMainFrame && find(wc, normalizedOrigin, permission);
      if (!target || !target.valid()) return false;
      const keys = kinds(permission, details.mediaType ? [details.mediaType] : []);
      if (permission === 'media') {
        if (target.mediaPaused || !keys.length || !wc || httpUrl(details.requestingUrl)?.origin !== normalizedOrigin)
          return false;
      }
      return verdict(keys, target.rules, target.access.once) === 'grant';
    });
  }

  private setSound(owner: BrowserOwner, tab: Tab) {
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    const origin = httpUrl(contents.getURL())?.origin;
    const profile = this.protection.profile(tab.isolated ?? owner.profileId, owner.privateMode || !!tab.isolated);
    contents.setAudioMuted(
      !!tab.parked || (!tab.temporarySound && (tab.muted || (!!origin && profile.rules[origin]?.sound === 'block'))),
    );
  }

  private releaseNetwork(partition: Session) {
    partition.webRequest.onBeforeSendHeaders(null);
    partition.webRequest.onHeadersReceived(null);
    partition.webRequest.onErrorOccurred(null);
    partition.webRequest.onBeforeRequest(null);
    partition.setPermissionCheckHandler(() => false);
    partition.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    partition.setDisplayMediaRequestHandler((_req, cb) => cb(null));
  }

  private network(owner: BrowserOwner, partition: Session, isolated = false) {
    const profileId = owner.profileId;
    this.mediaHandlers(partition);
    // Scope optional cookie filtering to the exact top-level origin and embedded service.
    // Chromium supplies the cross-site classification, including public suffix handling.
    const strip = new Set<number>();
    partition.webRequest.onBeforeSendHeaders((details, done) => {
      strip.delete(details.id);
      const source = details.webContentsId && this.sites.get(details.webContentsId);
      if (!source || !source.tab || details.resourceType === 'mainFrame') return done({});
      const headers = details.requestHeaders;
      if ((headers['Sec-Fetch-Site'] ?? headers['sec-fetch-site']) !== 'cross-site') return done({});
      const tab = source.tab,
        top = tab.access?.origin,
        embedded = httpUrl(details.url)?.origin;
      if (!top || !embedded || embedded === top) return done({});
      if ((tab.embedded?.size ?? 0) < 40) (tab.embedded ??= new Set()).add(embedded);
      const rules = this.protection.profile(tab.isolated ?? profileId, isolated || source.owner.privateMode).rules[top];
      const pass = tab.cookiePass;
      if (
        rules?.cookies !== 'block' ||
        (pass && pass.top === top && pass.embedded === embedded && pass.until > Date.now())
      )
        return done({});
      strip.add(details.id);
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'cookie') delete headers[name];
      done({ requestHeaders: headers });
    });
    partition.webRequest.onHeadersReceived((details, done) => {
      if (!strip.delete(details.id) || !details.responseHeaders) return done({});
      const headers = details.responseHeaders;
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'set-cookie') delete headers[name];
      done({ responseHeaders: headers });
    });
    partition.webRequest.onErrorOccurred((details) => {
      strip.delete(details.id);
    });
    partition.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const source = details.webContentsId ? this.sites.get(details.webContentsId) : undefined;
      const current = source?.owner ?? [...this.windows.values()].find((candidate) => candidate.session === partition);
      const tab = source?.tab;
      const url = httpUrl(details.url);
      if (url && (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame')) {
        if (this.protection.matches(url.hostname)) {
          if (tab && current && details.resourceType === 'mainFrame') {
            tab.error = 'Navigation blocked by HaGeZi TIF · ' + url.hostname;
            this.layout(current);
            this.update(current);
          }
          return callback({ cancel: true });
        }
        if (details.resourceType === 'mainFrame') {
          const policy = this.policies.get(profileId) ?? defaultPolicy();
          const decision = httpsDecision(
            url,
            details.method,
            policy.mode,
            isolated ? new Set() : policy.exceptionOrigins,
          );
          if (decision.redirectURL && tab) tab.secureUpgrade = true;
          if (decision.cancel || decision.redirectURL) return callback(decision);
        }
      }
      let blocked = false;
      if (current && (current.session === partition || isolated) && !current.closed) {
        try {
          const pause = tab?.pause;
          const paused =
            pause &&
            pause.origin === httpUrl(source?.contents.getURL())?.origin &&
            (!pause.until || pause.until > Date.now());
          if (!paused) {
            const context = this.scope(current);
            blocked =
              this.options.shouldBlockRequest?.(
                details,
                isolated && tab?.isolated
                  ? { ...context, privateMode: true, profileId: tab.isolated, session: partition }
                  : context,
              ) === true;
          }
          if (
            blocked &&
            tab &&
            !tab.extensionId &&
            tab.access?.origin &&
            tab.access.origin === httpUrl(source?.contents.getURL())?.origin
          ) {
            tab.blocked = (tab.blocked ?? 0) + 1;
            if (url && (tab.domains?.size ?? 0) < 500) (tab.domains ??= new Set()).add(url.hostname);
            if (!isolated && !current.privateMode) this.protection.record(profileId, 'blocked');
            tab.counterTimer ??= setTimeout(() => {
              tab.counterTimer = undefined;
              this.update(current);
            }, 300);
          }
        } catch {
          /* Optional filtering must not interfere with HTTPS policy. */
        }
      }
      callback({ cancel: blocked });
    });
  }

  private copyClean(owner: BrowserOwner, tab: Tab, url: string) {
    const clean = cleanLink(url);
    clipboard.writeText(clean);
    if (!owner.privateMode && !tab.isolated && clean !== url) this.protection.record(owner.profileId, 'cleaned');
  }

  private async securityAction(owner: BrowserOwner, tab: Tab, args: Record<string, unknown>) {
    const contents = tab.view?.webContents;
    const site = httpUrl(contents?.getURL());
    const ephemeral = owner.privateMode || !!tab.isolated;
    const id = tab.isolated ?? owner.profileId;
    const profile = this.protection.profile(id, ephemeral);
    const origin = site?.origin;
    const current = () => {
      if (
        !contents ||
        !origin ||
        args.id !== tab.id ||
        args.origin !== origin ||
        tab.url !== contents.getURL() ||
        tab.view?.webContents !== contents ||
        contents.isDestroyed() ||
        owner.activeId !== tab.id ||
        contents.isLoadingMainFrame() ||
        httpUrl(contents.getURL())?.origin !== origin
      )
        throw Error('The page changed');
      return contents;
    };
    switch (args.op) {
      case 'read':
        break;
      case 'pauseMedia':
      case 'resumeMedia': {
        const page = current();
        if (!origin || !tab.access || tab.access.origin !== origin) throw Error('The page changed');
        const pause = args.op === 'pauseMedia';
        if (pause && !tab.access.granted.size) throw Error('The page changed');
        tab.access.revision++;
        tab.pausedMediaOrigin = pause ? origin : undefined;
        // A permission check cannot end an existing stream. Only reload on explicit stop.
        // Keep the indicator until the old document has actually gone away.
        if (pause) page.reload();
        break;
      }
      case 'devices':
        deviceTest(owner.window, String(args.locale));
        break;
      case 'windows':
        if (args.kind !== 'sound' && args.kind !== 'privacy-webcam' && args.kind !== 'privacy-microphone')
          throw Error('Unknown device');
        await shell.openExternal('ms-settings:' + args.kind);
        break;
      case 'copy':
        this.copyClean(owner, tab, current().getURL());
        break;
      case 'pause': {
        current();
        if (![0, 15, 60, -1].includes(Number(args.value)) || !origin) throw Error('Invalid duration');
        const minutes = Number(args.value);
        clearTimeout(tab.pauseTimer);
        tab.pause = minutes < 0 ? undefined : { origin, until: minutes ? Date.now() + minutes * 60000 : 0 };
        if (minutes > 0)
          tab.pauseTimer = setTimeout(() => {
            tab.pause = undefined;
            this.update(owner);
          }, minutes * 60000);
        break;
      }
      case 'cookiePass': {
        current();
        if (!origin || typeof args.embedded !== 'string' || !tab.embedded?.has(args.embedded))
          throw Error('Unknown embedded service');
        tab.cookiePass = { top: origin, embedded: args.embedded, until: Date.now() + 900000 };
        break;
      }
      case 'clear': {
        current();
        if (!origin) throw Error('Missing origin');
        const cookies = args.cookies === true;
        const text =
          args.locale === 'tr'
            ? [
                'Site verileri silinsin mi?',
                'Üst alan adının ve alt alanların çerezleri de silinir. Oturumlar kapanabilir.',
                'İptal',
                'Site verilerini sil',
              ]
            : args.locale === 'sv'
              ? [
                  'Rensa webbplatsdata?',
                  'Kakor för huvuddomänen och underdomäner tas också bort. Du kan bli utloggad.',
                  'Avbryt',
                  'Rensa webbplatsdata',
                ]
              : [
                  'Clear site data?',
                  'Cookies for the entire parent domain and sibling sites will also be removed. This can sign you out.',
                  'Cancel',
                  'Clear site data',
                ];
        const choice = await appDialogs.showMessageBox(owner.window, {
          type: 'warning',
          message: text[0],
          detail: origin + '\nLocal storage · IndexedDB · Service workers' + (cookies ? '\n' + text[1] : ''),
          buttons: text.slice(2),
          defaultId: 0,
          cancelId: 0,
        });
        if (choice.response === 1)
          await current().session.clearData({
            origins: [origin],
            originMatchingMode: 'origin-in-all-contexts',
            dataTypes: cookies
              ? ['localStorage', 'indexedDB', 'serviceWorkers', 'cookies']
              : ['localStorage', 'indexedDB', 'serviceWorkers'],
          });
        break;
      }
      case 'rule': {
        current();
        const key = args.key as Permission;
        if (
          !origin ||
          (key !== 'sound' && !origin.startsWith('https://') && args.value === 'allow') ||
          !permissions.includes(key) ||
          !['ask', 'allow', 'block'].includes(String(args.value)) ||
          (ephemeral && args.value === 'allow' && key !== 'sound')
        )
          throw Error('Invalid permission');
        const rules = profile.rules[origin] ?? {};
        if (args.value === 'allow' || args.value === 'block') rules[key] = args.value;
        else delete rules[key];
        if (Object.keys(rules).length) profile.rules[origin] = rules;
        else delete profile.rules[origin];
        break;
      }
      case 'reset':
        if (typeof args.site !== 'string' || !Object.hasOwn(profile.rules, args.site)) throw Error('Unknown site');
        delete profile.rules[args.site];
        break;
      case 'report':
        if (ephemeral || typeof args.enabled !== 'boolean') throw Error('Invalid setting');
        profile.collect = args.enabled;
        break;
      case 'erase':
        profile.days = [];
        break;
      case 'dns':
        if (ephemeral || typeof args.value !== 'string') throw Error('Invalid DNS setting');
        this.protection.configure(args.value);
        this.db.set('secure-dns', this.protection.dns);
        break;
      case 'threatToggle':
        if (ephemeral || typeof args.enabled !== 'boolean') throw Error('Invalid threat filter option');
        this.db.set('threat-filter', args.enabled);
        this.protection.enabled = args.enabled;
        break;
      case 'threats':
        if (ephemeral) throw Error('Use a regular profile');
        await this.protection.refresh();
        break;
      default:
        throw Error('Unknown security operation');
    }
    if (['rule', 'reset', 'report', 'erase'].includes(String(args.op)) && !ephemeral) this.protection.save(id);
    if (args.op === 'rule' || args.op === 'reset') {
      for (const window of this.windows.values()) {
        for (const item of window.tabs) {
          if (
            (item.isolated ?? window.profileId) !== id ||
            item.access?.origin !== (args.op === 'reset' ? args.site : origin)
          )
            continue;
          if (item.access) item.access.revision++;
          if (args.op === 'reset' || args.key === 'sound') item.temporarySound = false;
          if (args.op === 'reset' || args.key === 'cookies') item.cookiePass = undefined;
          if (args.op === 'reset') item.access?.once.clear();
          else item.access?.once.delete(String(args.key));
          this.setSound(window, item);
        }
        this.update(window);
      }
    }
    if (args.op !== 'read') this.update(owner);
    return {
      origin,
      rules: profile.rules,
      collect: profile.collect,
      totals: [1, 7, 30].map((n) => totals(profile.days, n)),
      embedded: [...(tab.embedded ?? [])],
      cookiePass: tab.cookiePass?.top === origin ? tab.cookiePass : undefined,
      threatEnabled: this.protection.enabled,
      domains: [...(tab.domains ?? [])],
      dns: this.protection.dns,
      threatCount: this.protection.size,
      updated: this.protection.updated,
      pause: tab.pause?.origin === origin ? tab.pause?.until : undefined,
      ephemeral,
    };
  }

  private setupSession(owner: BrowserOwner) {
    this.options.configureSession?.(owner.session, this.scope(owner));
    const existing = this.sessions.get(owner.profileId);
    if (existing) return existing;
    this.policy(owner);
    const partition = owner.session;
    const profileId = owner.profileId;
    this.network(owner, partition);
    if (!owner.privateMode) {
      this.extensionMenus.configureSession(partition);
      const download = (event: Electron.Event, item: DownloadItem, contents: WebContents) => {
        const source = contents && this.sites.get(contents.id);
        if (source?.tab?.parked) return event.preventDefault();
        if (
          event.defaultPrevented ||
          !source?.tab ||
          source.tab.extensionId ||
          source.contents !== contents ||
          source.owner.privateMode ||
          source.owner.closed ||
          source.owner.switching ||
          source.owner.session !== partition
        )
          return;
        this.observeExtensionDownload(partition, item);
      };
      this.sessionDownloadListeners.set(partition, download);
      partition.on('will-download', download);
    }
    const ready = owner.privateMode ? Promise.resolve() : this.extensions.restore(profileId, partition);
    this.sessions.set(profileId, ready);
    return ready;
  }

  private observeExtensionDownload(partition: Session, item: DownloadItem) {
    const url = httpUrl(item.getURLChain()[0] ?? item.getURL());
    const finalUrl = httpUrl(item.getURL());
    if (!url || !finalUrl) return;
    for (const address of [url, finalUrl]) {
      address.search = '';
      address.hash = '';
    }
    const id = this.nextExtensionDownloadId++;
    this.extensionMenus.emitCompat(partition, 'downloads.onCreated', [
      {
        id,
        url: url.href,
        finalUrl: finalUrl.href,
        filename: item.getFilename(),
        startTime: new Date(item.getStartTime() * 1000).toISOString(),
        state: 'in_progress',
        paused: item.isPaused(),
        mime: item.getMimeType(),
        incognito: false,
        bytesReceived: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
      },
    ]);
    let state = 'in_progress';
    let paused = item.isPaused();
    const change = (nextState: string, nextPaused: boolean) => {
      const delta: Record<string, unknown> = { id };
      if (state !== nextState) delta.state = { previous: state, current: nextState };
      if (paused !== nextPaused) delta.paused = { previous: paused, current: nextPaused };
      if (state === nextState && paused === nextPaused) return;
      state = nextState;
      paused = nextPaused;
      this.extensionMenus.emitCompat(partition, 'downloads.onChanged', [delta]);
    };
    item.on('updated', (_event, status) =>
      change(status === 'interrupted' ? 'interrupted' : 'in_progress', item.isPaused()),
    );
    item.once('done', (_event, status) => change(status === 'completed' ? 'complete' : 'interrupted', false));
  }

  private emitWindowFocus(partition: Session) {
    if (this.disposed || !partition.isPersistent()) return;
    const focused = [...this.windows.values()].find(
      (owner) =>
        !owner.closed &&
        !owner.switching &&
        !owner.privateMode &&
        owner.session === partition &&
        !owner.window.isDestroyed() &&
        owner.window.isFocused(),
    );
    const id = focused?.windowId ?? -1;
    if (id === (this.focusedExtensionWindows.get(partition) ?? -1)) return;
    this.focusedExtensionWindows.set(partition, id);
    this.extensionMenus.emitCompat(partition, 'windows.onFocusChanged', [id]);
  }

  private extensionWindows(partition: Session) {
    return [...this.windows.values()].filter(
      (owner) =>
        !owner.closed &&
        !owner.switching &&
        !owner.privateMode &&
        owner.session === partition &&
        !owner.window.isDestroyed(),
    );
  }

  private extensionCurrentWindow(caller: CompatCaller, windows: BrowserOwner[]) {
    const source = caller.gestureTabId ?? caller.contents?.id;
    const sourceWindow = source === undefined ? undefined : this.sites.get(source)?.owner;
    return sourceWindow && windows.includes(sourceWindow)
      ? sourceWindow
      : this.extensionFocusedWindow(caller.session, windows);
  }

  private extensionFocusedWindow(partition: Session, windows: BrowserOwner[]) {
    return (
      windows.find(({ window }) => window.isFocused()) ??
      windows.find(({ windowId }) => windowId === this.focusedExtensionWindows.get(partition)) ??
      windows[0]
    );
  }

  private extensionWindowTabs(caller: CompatCaller, owner: BrowserOwner) {
    return owner.tabs.flatMap((tab) => {
      const contents = tab.view?.webContents;
      if (!contents || contents.isDestroyed() || (tab.extensionId && tab.extensionId !== caller.extensionId)) return [];
      const value = this.extensionTab(contents);
      return value ? [value] : [];
    });
  }

  private extensionTabs(caller: CompatCaller, method: 'get' | 'query', args: unknown[]) {
    const windows = this.extensionWindows(caller.session);
    if (method === 'get') {
      const tab = windows.flatMap((owner) => this.extensionWindowTabs(caller, owner)).find(({ id }) => id === args[0]);
      if (!tab) throw new Error('The requested tab is outside the extension profile or is not loaded.');
      return tab;
    }
    const query = requestFields(args[0]);
    const current = this.extensionCurrentWindow(caller, windows);
    const focused = this.extensionFocusedWindow(caller.session, windows);
    const patterns = typeof query.url === 'string' ? [query.url] : query.url;
    if (
      patterns !== undefined &&
      (!Array.isArray(patterns) ||
        patterns.length > 128 ||
        patterns.some((pattern) => typeof pattern !== 'string' || pattern.length > 1024))
    )
      throw new Error('Invalid tab URL filter.');
    if (query.title !== undefined && (typeof query.title !== 'string' || query.title.length > 512)) {
      throw new Error('Invalid tab title filter.');
    }
    const titlePattern = typeof query.title === 'string' ? query.title : undefined;
    const windowId = query.windowId === -2 ? current?.windowId : query.windowId;
    const booleanProperties = ['active', 'audible', 'discarded', 'highlighted', 'pinned'] as const;
    return windows
      .filter(
        (owner) =>
          (query.windowType === undefined || query.windowType === 'normal') &&
          (query.currentWindow === undefined || query.currentWindow === (owner === current)) &&
          (query.lastFocusedWindow === undefined || query.lastFocusedWindow === (owner === focused)) &&
          (query.windowId === undefined || owner.windowId === windowId),
      )
      .flatMap((owner) => this.extensionWindowTabs(caller, owner))
      .filter(
        (tab) =>
          booleanProperties.every((key) => query[key] === undefined || query[key] === tab[key]) &&
          (query.index === undefined || query.index === tab.index) &&
          (query.status === undefined || query.status === tab.status) &&
          (query.muted === undefined || query.muted === tab.mutedInfo.muted) &&
          ((patterns === undefined && titlePattern === undefined) ||
            (this.extensionCanReadTab(caller.session, caller.extensionId, tab.url) &&
              (patterns === undefined || patterns.some((pattern) => matchExtensionUrl(pattern, tab.url))) &&
              (titlePattern === undefined || matchesTabTitle(titlePattern, tab.title)))),
      );
  }

  private extensionWindow(caller: CompatCaller, method: 'get' | 'getAll' | 'getCurrent', args: unknown[]) {
    const windows = this.extensionWindows(caller.session);
    const current = this.extensionCurrentWindow(caller, windows);
    const query = args[method === 'get' ? 1 : 0];
    const options = query === undefined ? {} : requestFields(query);
    if (
      options.windowTypes !== undefined &&
      (!Array.isArray(options.windowTypes) || options.windowTypes.some((value) => typeof value !== 'string'))
    )
      throw new Error('Invalid window type filter.');
    const eligible = options.windowTypes === undefined || options.windowTypes.includes('normal') ? windows : [];
    const describe = (owner: BrowserOwner) => {
      const { window, windowId } = owner;
      const { x, y, width, height } = window.getBounds();
      const state = window.isFullScreen()
        ? 'fullscreen'
        : window.isMinimized()
          ? 'minimized'
          : window.isMaximized()
            ? 'maximized'
            : 'normal';
      return {
        id: windowId,
        focused: window.isFocused(),
        incognito: false,
        type: 'normal' as const,
        state,
        top: y,
        left: x,
        width,
        height,
        ...(options.populate === true ? { tabs: this.extensionWindowTabs(caller, owner) } : {}),
      };
    };
    if (method === 'getAll') return eligible.map(describe);
    const owner =
      method === 'getCurrent' || args[0] === -2 ? current : eligible.find(({ windowId }) => windowId === args[0]);
    if (!owner || !eligible.includes(owner)) throw new Error('The requested window is outside the extension profile.');
    return describe(owner);
  }

  private extensionFrame(frame: WebFrameMain, url: string) {
    const parent = frame.parent;
    const documentId = this.extensionDocuments.get(frame) ?? randomUUID();
    this.extensionDocuments.set(frame, documentId);
    return {
      url,
      documentId,
      processId: frame.processId,
      frameId: parent ? frame.frameTreeNodeId : 0,
      parentFrameId: parent ? (parent.parent ? parent.frameTreeNodeId : 0) : -1,
      documentLifecycle: 'active',
      frameType: parent ? 'sub_frame' : 'outermost_frame',
    };
  }

  private extensionNavigation(caller: CompatCaller, method: 'getFrame' | 'getAllFrames', args: unknown[]) {
    const { tabId, frameId } = requestFields(args[0]);
    if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId)) throw new Error('A browser tab ID is required.');
    const site = this.sites.get(tabId);
    if (
      !site?.tab ||
      site.tab.parked ||
      site.tab.isolated ||
      site.tab.extensionId ||
      site.owner.closed ||
      site.owner.switching ||
      site.owner.privateMode ||
      site.owner.session !== caller.session ||
      site.contents.isDestroyed()
    )
      return null;
    const frames = site.contents.mainFrame.framesInSubtree.filter(
      (frame) => !frame.detached && !frame.isDestroyed() && httpUrl(frame.url),
    );
    if (method === 'getAllFrames') return frames.map((frame) => this.extensionFrame(frame, frame.url));
    const frame = frames.find((candidate) => (candidate.parent ? candidate.frameTreeNodeId : 0) === frameId);
    return frame ? this.extensionFrame(frame, frame.url) : null;
  }

  private recoveryEnabled(workspace: Workspace) {
    // Named profile roots have dedicated partitions, but independent recovery stores.
    return !workspace.isolated || this.db.get(`profile-ui:${workspace.profileId}`) !== undefined;
  }

  private arrangement(owner: BrowserOwner, workspace: Workspace, empty = false): Arrangement {
    if (empty || owner.privateMode || !owner.primary ||
      (this.recoveryEnabled(workspace) && this.recovery.interrupted(workspace.profileId, workspace.id))) {
      return { tabs: [], recent: [], vertical: false };
    }
    return loadArrangement(this.db, workspace.id);
  }

  private applyArrangement(owner: BrowserOwner, saved: Arrangement, startOnHome: boolean) {
    // Keep the tab strip preferences and recent history without navigating to a saved page at launch.
    owner.tabs = !startOnHome && saved.tabs.length ? collectGroups(saved.tabs) : [blankTab()];
    owner.recent = saved.recent;
    owner.activeId = owner.tabs.find((item) => item.id === ('activeId' in saved ? saved.activeId : undefined))?.id ?? owner.tabs[0].id;
    owner.vertical = saved.vertical;
  }

  private persist(owner: BrowserOwner) {
    if (owner.closed || owner.switching) return;
    this.recovery.checkpoint(owner);
    if (!owner.primary) return;
    this.db.set(`tabs:${owner.workspaceId}`, {
      tabs: owner.tabs.filter((item) => !item.isolated).map(storedTab),
      recent: owner.recent.map(storedTab),
      activeId: owner.activeId,
      vertical: owner.vertical,
    });
  }

  async openWindow(request: WindowRequest = {}, from?: BrowserOwner): Promise<BaseWindow> {
    if (this.disposed) throw new Error('The browser is shutting down.');
    await this.protection.ready;
    const destination = httpUrl(request.url) ?? localHtml(request.url);
    if (request.url !== undefined && !destination)
      throw new Error('Open a web address or a local HTML file.');
    const guestMode = request.guestMode === true || from?.guestMode === true;
    const privateMode = request.privateMode === true || guestMode;
    const firstWindow = !from && !request.workspaceId &&
      ![...this.windows.values()].some((owner) => !owner.privateMode && !owner.closed);
    const startup = firstWindow ? this.profiles().find((profile) => profile.startup && !profile.archived) : undefined;
    const recent = this.workspaces.find(
      (entry) => entry.id === this.lastWorkspace && !this.profileMeta(entry.profileId).archived,
    );
    const workspace = this.workspace(
      request.workspaceId ??
        (from && !from.privateMode
          ? from.workspaceId
          : (startup?.activeWorkspaceId ??
            recent?.id ??
            this.workspaces.find((item) => !this.profileMeta(item.profileId).archived)?.id)),
    );
    if (!privateMode && this.profileMeta(workspace.profileId).archived)
      throw new Error('Restore this profile before opening it.');
    const regular = [...this.windows.values()].find(
      (entry) => entry.primary && !entry.closed && entry.workspaceId === workspace.id,
    );
    if (request.reuse && !privateMode && regular) {
      this.activateWindow(regular);
      if (destination) this.ingress(regular, destination.href);
      return regular.window;
    }

    const profileId = privateMode ? `private-${randomUUID()}` : workspace.profileId;
    const partition = session.fromPartition(privateMode ? profileId : `persist:sapifortis-${profileId}`, {
      cache: !privateMode,
    });
    const display = from ? screen.getDisplayMatching(from.window.getBounds()) : screen.getPrimaryDisplay();
    const bounds = windowBounds(this.db, display.workArea, display.id);
    const window = new BaseWindow({
      ...bounds,
      ...windowCaptionOptions(),
      minWidth: 800,
      minHeight: 535,
      show: false,
      title: guestMode
        ? 'Sapifortis Browser · Guest'
        : privateMode
          ? 'Sapifortis Browser · Private'
          : this.profileWindowTitle(profileId),
      backgroundColor: colours.browser,
    });
    window.setMenu(null);
    const shell = new WebContentsView({
      webPreferences: {
        ...remotePreferences(session.defaultSession),
        preload: this.options.preloadPath,
        ...(this.options.hiddenTestWindow ? { backgroundThrottling: false } : {}),
        // PDF.js needs compositor frames even when the test window is never shown.
        ...(this.options.hiddenTestWindow && process.argv.includes('--offscreen-shell') ? { offscreen: true } : {}),
      },
    });
    shell.setBackgroundColor('#00000000');
    const owner: BrowserOwner = {
      window,
      windowId: window.id,
      shell,
      session: partition,
      profileId,
      localeProfileId: privateMode ? from?.profileId : undefined,
      privateMode,
      guestMode,
      workspaceId: workspace.id,
      recoveryEnabled: !privateMode && this.recoveryEnabled(workspace),
      parked: new Map(),
      primary: !privateMode && !regular,
      tabs: [],
      recent: [],
      activeId: '',
      vertical: false,
      viewport: { ...zeroViewport },
      popups: new Map(),
      overlay: false,
      switching: true,
      closed: false,
    };
    this.windows.set(shell.webContents.id, owner);
    window.contentView.addChildView(shell);
    shell.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    shell.webContents.on('will-frame-navigate', (event) => event.preventDefault());
    shell.webContents.on('will-redirect', (event) => event.preventDefault());
    let recoveries = 0;
    shell.webContents.on('render-process-gone', () => {
      if (owner.closed) return;
      setPdfDirty(window, false);
      owner.viewport = { ...zeroViewport };
      owner.overlay = false;
      this.layout(owner);
      if (++recoveries <= 1) void shell.webContents.loadURL(this.options.shellUrl).catch(() => window.destroy());
      else window.destroy();
    });
    shell.webContents.on('before-input-event', (event, input) => this.shortcut(owner, event, input, true));
    this.bindHtmlDrop(owner, shell.webContents);
    const resize = () => this.layout(owner);
    window.on('resize', resize);
    window.on('enter-full-screen', () => {
      resize();
      this.update(owner);
    });
    window.on('leave-full-screen', () => {
      resize();
      this.update(owner);
    });
    window.on('restore', () => {
      resize();
      this.update(owner);
    });
    window.on('show', () => this.update(owner));
    window.on('hide', () => this.update(owner));
    window.on('minimize', () => { this.update(owner); this.scheduleMini(owner); });
    window.on('focus', () => {
      clearTimeout(owner.miniTimer);
      if (owner.mini?.tab.id === owner.activeId) this.endMini(owner);
      if (!this.disposed && !owner.privateMode && !owner.switching) this.rememberWorkspace(owner);
      this.emitWindowFocus(owner.session);
    });
    window.on('blur', () => {
      this.scheduleMini(owner);
      setImmediate(() => this.emitWindowFocus(owner.session));
    });
    window.on('close', event => {
      if (!owner.closed && !confirmPdfClose(window)) { event.preventDefault(); return; }
      if (!owner.primary || owner.closed) return;
      const bounds = window.getNormalBounds();
      const display = screen.getDisplayMatching(bounds);
      this.db.set(`window:${display.id}`, bounds);
      this.persist(owner);
    });
    window.on('closed', () => this.closeOwner(owner));

    try {
      this.applyArrangement(owner, this.arrangement(owner, workspace, request.empty), firstWindow);
      this.layout(owner);
      await Promise.all([this.setupSession(owner), shell.webContents.loadURL(this.options.shellUrl)]);
      if (owner.closed) return window;
      owner.switching = false;
      if (destination) this.ingress(owner, destination.href);
      else this.ensureView(owner, this.current(owner));
      this.recovery.checkpoint(owner);
      if (!this.options.hiddenTestWindow) {
        window.show();
        shell.webContents.focus();
      }
      for (const item of this.windows.values()) this.update(item);
      return window;
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
  }

  private closeOwner(owner: BrowserOwner) {
    if (owner.closed) return;
    if (!this.disposed && !owner.privateMode && !owner.guestMode &&
        ![...this.windows.values()].some(w=>w!==owner && !w.closed && w.profileId===owner.profileId))
      this.options.onLastProfileWindow?.(owner.profileId,this.syncTabs(owner.profileId));
    owner.closed = true;
    clearTimeout(owner.miniTimer);
    this.endMini(owner);
    if (!this.disposed) this.recovery.record(owner, 'window');
    this.windows.delete(owner.shell.webContents.id);
    this.emitWindowFocus(owner.session);
    this.sidePanels.forgetWindow(owner.windowId);
    this.extensions.forgetOwner(owner.shell.webContents.id);
    for (const child of owner.popups.values()) if (!child.window.isDestroyed()) child.window.destroy();
    for (const tab of owner.tabs) this.destroyTab(owner, tab);
    this.clearParked(owner);
    closeContents(owner.shell.webContents);
    if (owner.privateMode) {
      this.releaseNetwork(owner.session);
      this.protection.forget(owner.profileId);
      this.sessions.delete(owner.profileId);
      this.policies.delete(owner.profileId);
      owner.session.webRequest.onBeforeRequest(null);
      void owner.session.clearStorageData().catch(() => undefined);
      void owner.session.clearCache().catch(() => undefined);
      void owner.session.closeAllConnections().catch(() => undefined);
    }
    if (!this.disposed && !owner.privateMode) for (const item of this.windows.values()) this.update(item);
  }

  private releaseTabBindings(owner: BrowserOwner, tab: Tab) {
    if (owner.mini?.tab === tab) this.endMini(owner);
    if (owner.fullscreenId === tab.id) owner.fullscreenId = undefined;
    clearTimeout(tab.pauseTimer);
    tab.pause = undefined;
    tab.temporarySound = false;
    tab.cookiePass = undefined;
    clearTimeout(tab.counterTimer);
    tab.counterTimer = undefined;
    const contents = tab.view?.webContents;
    if (contents && !contents.isDestroyed()) {
      this.extensionDebugger.release(contents.id);
      this.sidePanels.forgetTab(owner.session, contents.id);
    }
    for (const child of owner.popups.values()) {
      if (child.openerId === tab.id && !child.window.isDestroyed()) child.window.destroy();
    }
  }

  private releaseIsolated(id: string, partition: Session) {
    if (partition.protocol.isProtocolHandled(localScheme)) partition.protocol.unhandle(localScheme);
    this.releaseNetwork(partition);
    this.protection.forget(id);
    void partition.clearStorageData().catch(() => undefined);
    void partition.closeAllConnections().catch(() => undefined);
  }

  private destroyTab(owner: BrowserOwner, tab: Tab) {
    this.releaseTabBindings(owner, tab);
    if (!tab.view) return;
    const view = tab.view;
    tab.access = undefined;
    tab.playing = false;
    tab.blocked = 0;
    tab.domains = undefined;
    tab.embedded = undefined;
    if (tab.isolated && !view.webContents.isDestroyed()) this.releaseIsolated(tab.isolated, view.webContents.session);
    tab.view = undefined;
    if (!owner.closed) owner.window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) this.sites.delete(view.webContents.id);
    closeContents(view.webContents);
  }

  private clearParked(owner: BrowserOwner, workspaceId?: string) {
    for (const [id, entry] of owner.parked) {
      if (workspaceId !== undefined && workspaceId !== id) continue;
      owner.parked.delete(id);
      for (const tab of entry.tabs) this.destroyTab(owner, tab);
    }
  }

  private discardPage(owner: BrowserOwner, tab: Tab) {
    this.destroyTab(owner, tab);
    tab.url = sessionNavigationUrl(tab.url);
    tab.findRequest = tab.findResult = tab.lastFind = undefined;
  }

  private parkWorkspace(owner: BrowserOwner) {
    this.endMini(owner);
    // The views stay attached to the same window and profile. Hide both panes before switching.
    this.layout(owner);
    const tabs: Tab[] = [];
    for (const tab of owner.tabs) {
      if (tab.isolated || tab.extensionId) {
        this.destroyTab(owner, tab);
        continue;
      }
      tabs.push(tab);
      const contents = tab.view?.webContents;
      if (!contents) continue;
      if (!tab.url || tab.crashed || tab.playing || tab.access?.pending || tab.access?.granted.size ||
        contents.isDestroyed() || contents.isCurrentlyAudible() || contents.isLoadingMainFrame()) {
        this.discardPage(owner, tab);
        continue;
      }
      tab.parked = true;
      this.releaseTabBindings(owner, tab);
      tab.access = freshAccess(tab.access?.origin);
      contents.setAudioMuted(true);
    }
    owner.parked.set(owner.workspaceId, {
      tabs, recent: owner.recent, activeId: owner.activeId, splitId: owner.splitId, vertical: owner.vertical,
    });
    // Release older hidden pages first, prioritizing the most recently viewed panes.
    const live = [...owner.parked.values()].flatMap((entry) => {
      const priority = (tab: Tab) => tab.id === entry.activeId ? 2 : tab.id === entry.splitId ? 1 : 0;
      return entry.tabs.filter((tab) => tab.view).sort((a, b) => priority(a) - priority(b));
    });
    for (const tab of live.slice(0, Math.max(0, live.length - maxParkedPages))) this.discardPage(owner, tab);
  }

  private layout(owner: BrowserOwner) {
    if (owner.closed) return;
    this.performance.layout(owner);
    const { width, height } = owner.window.getContentBounds();
    owner.shell.setBounds({ x: 0, y: 0, width, height });
    const area = owner.viewport;
    const x = Math.min(area.x, width);
    const y = Math.min(area.y, height);
    const pageArea = owner.fullscreenId
      ? { x: 0, y: 0, width, height }
      : {
          x,
          y,
          width: Math.min(width - x, area.width),
          height: Math.min(height - y, area.height),
        };
    const hasSplit = !!owner.splitId && owner.splitId !== owner.activeId && !owner.fullscreenId;
    const viewport = this.sidePanels.layout(
      this.sidePanelWindow(owner),
      pageArea,
      !owner.switching && !owner.fullscreenId && !owner.overlay,
      owner.extensionWidth, hasSplit,
    );
    const canShow = !owner.switching && viewport.width > 0 && viewport.height > 0;
    const split = hasSplit && viewport.width >= minimumSplitArea;
    const leftWidth = split ? splitSize(viewport.width, owner.splitRatio).value : viewport.width;
    for (const tab of owner.tabs) {
      const view = tab.view;
      if (!view || owner.mini?.tab === tab) continue;
      const left = tab.id === (owner.fullscreenId ?? owner.activeId);
      const right = split && tab.id === owner.splitId;
      const visible = canShow && !!tab.url && !tab.error && Boolean(left || right);
      const bounds = left
        ? { ...viewport, width: leftWidth }
        : {
            ...viewport,
            x: viewport.x + leftWidth + paneGutter,
            width: viewport.width - leftWidth - paneGutter,
          };
      const hiddenCompositor = this.options.hiddenTestWindow && view.webContents.isOffscreen();
      const previous = hiddenCompositor ? view.getBounds() : undefined;
      const wasVisible = hiddenCompositor && view.getVisible();
      if (!visible || !left || owner.overlay || owner.fullscreenId) tab.dismissCredentials?.();
      if (visible) view.setBounds(bounds);
      view.setVisible(visible);
      if (hiddenCompositor) {
        const contents = view.webContents;
        if (!visible && contents.isPainting()) contents.stopPainting();
        if (visible && !contents.isPainting()) contents.startPainting();
        if (visible && (!wasVisible || previous?.width !== bounds.width || previous?.height !== bounds.height))
          contents.invalidate();
      }
    }
    // Keep web pages in their normal panes while trusted chrome overlaps them.
    const root = owner.window.contentView;
    const children = root.children;
    if (owner.overlay && !owner.fullscreenId) {
      if (children.at(-1) !== owner.shell) root.addChildView(owner.shell);
    } else if (children[0] !== owner.shell) {
      root.addChildView(owner.shell, 0);
    }
  }

  private state(owner: BrowserOwner) {
    const active = this.current(owner);
    const contents = liveContents(active);
    const activeSite = httpUrl(active.url);
    const unusual = activeSite && unusualHost(activeSite.hostname);
    const documentOrigin = activeSite?.origin;
    if (activeSite) activeSite.protocol = 'http:';
    const policy = this.policy(owner);
    return {
      blocked: active.blocked ?? 0,
      unusual,
      paused: !!active.pause && active.pause.origin === documentOrigin,
      tabs: owner.tabs.map((tab) => {
        // A closing view can outlive its WebContents during another tab's audio event.
        const page = liveContents(tab);
        return {
          isolated: !!tab.isolated,
          miniAvailable: !!this.miniSite(owner,tab),
          miniOpen: owner.mini?.tab === tab,
          access: [...(tab.access?.granted ?? [])],
          mediaPaused: !!tab.pausedMediaOrigin && tab.pausedMediaOrigin === tab.access?.origin,
          audible: page?.isCurrentlyAudible() ?? false,
          id: tab.id,
          title: tab.title,
          url: tab.url,
          pinned: tab.pinned,
          muted: page?.isAudioMuted() ?? tab.muted,
          favicon: tab.favicon,
          group: tab.group,
          tabColor: tab.tabColor,
          crashed: tab.crashed,
          loading: page?.isLoadingMainFrame() ?? false,
        };
      }),
      activeId: active.id,
      url: active.url,
      canBack: active.homeSourceId
        ? owner.tabs.some((tab) => tab.id === active.homeSourceId)
        : (contents?.navigationHistory.canGoBack() ?? false),
      canForward: contents?.navigationHistory.canGoForward() ?? false,
      privateMode: owner.privateMode,
      guestMode: owner.guestMode,
      profileId: owner.profileId,
      workspaceId: owner.workspaceId,
      recoveryEnabled: owner.recoveryEnabled,
      recoveryAvailable: owner.recoveryEnabled && this.recovery.pending(owner.profileId),
      workspaces: owner.privateMode ? [] : this.workspaces.filter((item) => item.profileId === owner.profileId),
      recent: owner.recent.length,
      recentlyClosed: owner.privateMode ? [] : owner.recent.map(({ id, title, url }) => ({ id, title, url })),
      splitId: owner.splitId,
      vertical: owner.vertical,
      zoom: active.zoom,
      loading: contents?.isLoadingMainFrame() ?? false,
      error: active.error,
      findText: active.lastFind,
      findResult: active.findResult,
      fullscreen: owner.window.isFullScreen(),
      htmlFullscreen: owner.fullscreenId !== undefined,
      pageVisible: owner.mini?.tab !== active && !!active.view?.getVisible(),
      chromeOverlay: owner.overlay && !owner.fullscreenId && owner.window.contentView.children.at(-1) === owner.shell,
      extensionSidePanel: this.sidePanels.state(this.sidePanelWindow(owner)),
      windowVisible: owner.window.isVisible() && !owner.window.isMinimized(),
      mediaPriority:
        Boolean(owner.fullscreenId) ||
        owner.tabs.some((item) => item.access?.granted.size) ||
        (!owner.window.isMinimized() &&
          owner.tabs.some((tab) => tab.view?.getVisible() && !tab.muted && liveContents(tab)?.isCurrentlyAudible())),
      policy: policy.mode,
      searchProvider: policy.search,
      httpsException: activeSite ? policy.exceptionOrigins.has(activeSite.origin) : false,
      profiles: owner.privateMode ? [] : this.profiles(),
    };
  }

  private update(owner: BrowserOwner) {
    if (!owner.closed && !owner.shell.webContents.isDestroyed() && owner.tabs.length) {
      this.options.notify(owner.shell.webContents, 'browser.state', this.state(owner));
    }
  }

  private miniSite(owner:BrowserOwner,tab:Tab) {
    if (owner.privateMode || owner.guestMode || tab.parked || tab.isolated || tab.extensionId ||
        tab.crashed || tab.error || !tab.view || !tab.url) return;
    const url=httpUrl(tab.url);
    if (url?.protocol!=='https:') return;
    return meetingSite(tab.url) ?? (tab.access?.granted.size ? url.host : undefined);
  }

  private scheduleMini(owner:BrowserOwner) {
    clearTimeout(owner.miniTimer);
    if (owner.closed || owner.mini || owner.switching) return;
    const id=owner.activeId;
    owner.miniTimer=setTimeout(()=>{
      if (owner.closed || owner.switching || owner.window.isDestroyed() || id!==owner.activeId ||
          (owner.window.isFocused() && !owner.window.isMinimized()) ||
          owner.window.getChildWindows().some(w=>w.isVisible())) return;
      if (this.startMini(owner,this.current(owner))) this.update(owner);
    },350);
  }

  private endMini(owner:BrowserOwner) {
    const mini=owner.mini;
    if (!mini) return;
    owner.mini=undefined;
    mini.dispose();
    if (!owner.closed && !owner.window.isDestroyed() && !owner.switching) {
      this.layout(owner);
      this.update(owner);
    }
  }

  private startMini(owner:BrowserOwner,tab:Tab,manual=false) {
    const site=this.miniSite(owner,tab);
    const page=liveContents(tab);
    if (!site || !page || !tab.view || owner.mini || owner.closed || owner.switching ||
        owner.splitId || owner.fullscreenId || tab.access?.pending || tab.access?.navigating ||
        page.getURL()!==tab.url) return false;
    if (!manual && (tab.miniDismissed || !meetingSite(tab.url) ||
        !(tab.access?.granted.has('screen') || page.isCurrentlyAudible() || tab.playing))) return false;
    tab.dismissCredentials?.();
    try {
      const locale=this.options.locale?.(owner.profileId) ?? Promise.resolve(app.getLocale());
      const mini=meetingMini(owner.window,tab.view,site,locale,!!this.options.hiddenTestWindow,back=>{
        if (owner.mini?.tab!==tab) return;
        tab.miniDismissed=!back;
        this.endMini(owner);
        if (back && !owner.closed && !owner.switching && owner.tabs.includes(tab)) {
          this.activateWindow(owner);
          this.focusTab(owner,tab);
          this.persist(owner);
          this.update(owner);
        }
      });
      tab.miniDismissed=false;
      owner.mini={ tab, win:mini.win, dispose:mini.dispose };
      return true;
    } catch { return false; }
  }

  private focusTab(owner: BrowserOwner, tab: Tab) {
    if (owner.mini?.tab===tab) this.endMini(owner);
    if (tab.id!==owner.activeId) owner.agentSelection=(owner.agentSelection??0)+1;
    const previous = owner.tabs.find(item => item.id === owner.activeId);
    if (previous && previous !== tab && previous.view) this.extensionDebugger.deactivate(previous.view.webContents.id);
    if (owner.fullscreenId && owner.fullscreenId !== tab.id) this.leavePageFullscreen(owner);
    if (previous && previous!==tab && !owner.mini) this.startMini(owner,previous);
    if (owner.splitId === tab.id) owner.splitId = owner.activeId;
    owner.activeId = tab.id;
    this.ensureView(owner, tab);
    this.layout(owner);
    if (!this.options.hiddenTestWindow) {
      if (tab.view?.getVisible()) tab.view.webContents.focus();
      else owner.shell.webContents.focus();
    }
  }

  private createTab(owner: BrowserOwner, url = '', background = false, copy?: StoredTab, isolated = false): Tab {
    if (owner.tabs.length >= maxTabs) throw new Error('Tab limit reached.');
    const tab: Tab = { ...(copy ?? blankTab()), url, ...(isolated ? { isolated: 'isolated-' + randomUUID() } : {}) };
    if (!copy && url) tab.title = httpUrl(url)?.hostname ?? tab.title;
    owner.tabs.push(tab);
    if (tab.group) owner.tabs = collectGroups(owner.tabs);
    if (!background) this.focusTab(owner, tab);
    this.persist(owner);
    this.update(owner);
    return tab;
  }

  private bindHtmlDrop(owner: BrowserOwner, contents: WebContents, tab?: Tab) {
    contents.ipc.on('sapifortis:html-drop', (event, value: unknown) => {
      if (owner.closed || owner.switching || event.senderFrame !== contents.mainFrame ||
          (tab && (liveContents(tab) !== contents || !tab.view?.getVisible()))) return;
      const file = localHtml(value);
      if (file && owner.tabs.length < maxTabs) this.ingress(owner, file.href);
    });
  }

  private async pickHtml(owner: BrowserOwner) {
    const { canceled, filePaths } = await dialog.showOpenDialog(owner.window, {
      properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    const file = localHtml(filePaths[0]);
    if (!canceled && file && !owner.closed && !owner.switching) this.ingress(owner, file.href);
  }

  private ingress(owner: BrowserOwner, url: string) {
    if (localHtml(url)) {
      this.createTab(owner, url, false, undefined, true);
      return;
    }
    const current = this.current(owner);
    if (owner.tabs.length === maxTabs || !current.url) this.navigate(owner, url);
    else this.createTab(owner, url);
  }

  private navigate(owner: BrowserOwner, url: string) {
    const tab = this.current(owner);
    tab.homeSourceId = undefined;
    if (tab.extensionId || localHtml(tab.url)) {
      this.destroyTab(owner, tab);
      tab.extensionId = undefined;
    }
    if (owner.fullscreenId) this.leavePageFullscreen(owner);
    tab.url = url;
    tab.title = httpUrl(url)?.hostname ?? 'New tab';
    tab.favicon = undefined;
    tab.error = undefined;
    tab.crashed = false;
    tab.secureUpgrade = false;
    if (!url) {
      this.destroyTab(owner, tab);
      this.layout(owner);
      if (!this.options.hiddenTestWindow) owner.shell.webContents.focus();
    } else if (tab.view) {
      void tab.view.webContents.loadURL(url).catch(() => undefined);
      this.layout(owner);
    } else {
      this.ensureView(owner, tab);
    }
    if (!this.options.hiddenTestWindow && tab.view?.getVisible()) tab.view.webContents.focus();
    this.persist(owner);
    this.update(owner);
  }

  private guardContents(owner: BrowserOwner, contents: WebContents, allow: (url: string) => boolean) {
    contents.on('will-navigate', (event) => { if (!allow(event.url)) event.preventDefault(); });
    contents.on('will-redirect', (event) => { if (event.isMainFrame && !allow(event.url)) event.preventDefault(); });
    contents.on('content-bounds-updated', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('before-input-event', (event, input) => {
      // A shortcut in the floating meeting must never close or reload a different tab.
      if (owner.mini && liveContents(owner.mini.tab)===contents) {
        if (input.type==='keyDown' && input.control && input.key.toLowerCase()==='w') {
          event.preventDefault();
          owner.mini.tab.miniDismissed=true;
          this.endMini(owner);
        }
        return;
      }
      this.shortcut(owner, event, input);
    });
  }

  private ensureView(owner: BrowserOwner, tab: Tab, forPanel = false) {
    // Home is rendered by the trusted shell. Give tab-scoped panels a separate, empty
    // web contents ID without loading the shell or navigating the user's new tab.
    const emptyTarget = forPanel && !tab.url && !tab.isolated && !tab.extensionId && !owner.privateMode;
    const file = tab.isolated && localHtml(tab.url);
    const local = file ? localDocument(file) : undefined;
    if (owner.switching || tab.view || (!emptyTarget && (!tab.url || (!local && !tab.extensionId && !httpUrl(tab.url))))) return;
    if (tab.extensionId && !this.extensions.running(owner.profileId, owner.session, tab.extensionId)) return;
    const partition = tab.isolated
      ? session.fromPartition('isolated-' + randomUUID(), { cache: false })
      : owner.session;
    if (local) local.register(partition, net);
    else if (tab.isolated) {
      this.network(owner, partition, true);
      // Keep downloads out of the regular profile's archive and always ask for a destination.
      partition.on('will-download', (_event, item) =>
        item.setSaveDialogOptions({ properties: ['showOverwriteConfirmation'] }),
      );
    }
    const credentialPreload = !owner.privateMode && !tab.isolated && !tab.extensionId && this.options.credentialPreloadPath;
    const preferences = { ...remotePreferences(partition), disableHtmlFullscreenWindowResize: true,
      ...(!tab.extensionId && this.options.dropPreloadPath ? { preload: this.options.dropPreloadPath } : {}),
      ...(credentialPreload ? { preload: credentialPreload, enableBlinkFeatures: 'SpeakerSelection' } : {}) };
    const view = new WebContentsView({
      // Background throttling must match regular website views. Disabling it forces
      // pages to stay visible to Chromium and makes lifecycle freeze requests ineffective.
      webPreferences: this.options.hiddenTestWindow
        ? { ...preferences, offscreen: true }
        : preferences,
    });
    const contents = view.webContents;
    const currentView = () => !owner.closed && !tab.parked && tab.view === view && liveContents(tab) === contents;
    keepEmbeddedContentClickable(contents);
    tab.view = view;
    tab.error = undefined;
    tab.crashed = false;
    if (credentialPreload) tab.dismissCredentials = this.options.watchCredentials?.(contents, () => this.scope(owner), value => {
      if (currentView() && owner.activeId === tab.id) this.options.notify(owner.shell.webContents, 'credentials.hint', value);
    }, {
      bounds: () => currentView() && view.getVisible() && !owner.overlay && !owner.fullscreenId &&
        !owner.switching && owner.activeId === tab.id ? view.getBounds() : undefined,
      manage: login => this.options.notify(owner.shell.webContents, 'browser.command',
        { command: login ? 'manage-passwords' : 'manage-addresses' }),
    });
    this.sites.set(contents.id, { owner, tab, contents });
    if (!tab.extensionId) this.bindHtmlDrop(owner, contents, tab);
    if (credentialPreload) contents.ipc.handle('sapifortis:meeting-screen-devices', async event => {
      if (event.senderFrame !== contents.mainFrame) return;
      const target = this.accessTarget(contents, 'https://meet.google.com', true);
      if (target && !target.mediaPaused) await checkMeetingDevices(target, new URL(contents.getURL()));
    });
    if (credentialPreload) bindMeetingScreen(contents,
      () => this.accessTarget(contents, 'https://meet.google.com', true),
      () => owner.tabs.flatMap(other => {
        const page = liveContents(other);
        return page && page !== contents && page.session === partition && !other.isolated && !other.extensionId &&
          !other.parked && httpUrl(page.getURL()) ? [page] : [];
      }));
    const contentsId = contents.id;
    contents.once('destroyed', () => {
      this.sites.delete(contentsId);
      // A user-requested native close completes here only after Chromium allows the page to unload.
      if (owner.closed || owner.window.isDestroyed() || tab.view !== view || !this.closingTabs.has(tab)) return;
      tab.view = undefined;
      owner.window.contentView.removeChildView(view);
      this.extensionDebugger.release(contentsId);
      this.sidePanels.forgetTab(owner.session, contentsId);
      if (tab.isolated) this.releaseIsolated(tab.isolated, partition);
      this.closeTab(owner, tab);
    });
    owner.window.contentView.addChildView(view);
    if (this.options.hiddenTestWindow && contents.isOffscreen()) contents.setFrameRate(60);
    view.setBackgroundColor(colours.page);
    contents.setAudioMuted(tab.muted);
    let zoomSite = zoomKey(owner, tab);
    tab.zoom = this.pageZoom.read(zoomSite, tab.zoom);
    contents.setZoomMode('isolated');
    contents.on('zoom-changed', (_event, direction) => {
      if (!currentView() || !view.getVisible() || owner.switching) return;
      this.tabAction(owner, tab, direction === 'in' ? 'zoom-in' : 'zoom-out', {});
      this.update(owner);
    });
    contents.setZoomFactor(tab.zoom / 100);
    const extensionId = tab.extensionId;
    if (!owner.privateMode && !tab.isolated && !extensionId) {
      const partition = owner.session;
      const notifyNavigation = (
        event: 'webNavigation.onCommitted' | 'webNavigation.onCompleted',
        url: string,
        processId: number,
        routingId: number,
      ) => {
        if (
          !currentView() ||
          owner.switching ||
          owner.session !== partition ||
          !httpUrl(url)
        )
          return;
        const frame = webFrameMain.fromId(processId, routingId);
        if (!frame || frame.isDestroyed() || frame.detached || frame.top !== contents.mainFrame) return;
        if (event === 'webNavigation.onCommitted') this.extensionDocuments.set(frame, randomUUID());
        this.extensionMenus.emitCompat(partition, event, [
          {
            ...this.extensionFrame(frame, url),
            tabId: contents.id,
            timeStamp: Date.now(),
          },
        ]);
      };
      contents.on('did-frame-navigate', (_event, url, _code, _text, _main, processId, routingId) =>
        notifyNavigation('webNavigation.onCommitted', url, processId, routingId),
      );
      contents.on('did-frame-finish-load', (_event, _main, processId, routingId) => {
        const frame = webFrameMain.fromId(processId, routingId);
        if (frame && !frame.isDestroyed())
          notifyNavigation('webNavigation.onCompleted', frame.url, processId, routingId);
      });
    }
    const allow = (url: string) => currentView() &&
      (local ? !!local.display(url) : extensionId
        ? this.extensions.pageAllowed(owner.profileId, owner.session, extensionId, url)
        : httpUrl(url) !== undefined);
    this.guardContents(owner, contents, allow);
    contents.setWindowOpenHandler((details) => (extensionId || local ? { action: 'deny' } : this.popup(owner, tab, details)));
    contents.on('context-menu', (_event, params) => {
      if (!owner.closed && tab.view?.getVisible()) void this.contextMenu(owner, tab, params)
        .catch(() => console.warn('Context menu unavailable'));
    });
    contents.on('focus', () => {
      if (tab.id === owner.splitId && !owner.fullscreenId && view.getVisible()) {
        // Keep pane order stable when users click the companion pane.
        this.options.notify(owner.shell.webContents, 'browser.splitFocus', { id: tab.id });
      }
    });
    contents.on('did-start-navigation', (details) => {
      if (!currentView() || !details.isMainFrame || details.isSameDocument) return;
      if (owner.mini?.tab===tab) this.endMini(owner);
      tab.miniDismissed=false;
      tab.playing=false;
      if (tab.access) {
        tab.access.navigating = true;
        tab.access.revision++;
      }
      tab.closeVetoUntil = undefined;
      tab.error = undefined;
      tab.secureUpgrade = false;
      tab.findResult = undefined;
      tab.lastFind = undefined;
      tab.findRequest = undefined;
      if (allow(details.url)) tab.url = local?.display(details.url) ?? details.url;
      this.layout(owner);
      this.update(owner);
    });
    const notify = () => { if (currentView()) this.update(owner); };
    contents.on('did-start-loading', notify);
    contents.on('did-stop-loading', () => {
      if (currentView() && tab.access) tab.access.navigating = false;
      notify();
    });
    contents.on('audio-state-changed', notify);
    contents.on('media-started-playing', () => {
      if (tab.view !== view) return;
      if (tab.parked) this.discardPage(owner, tab);
      else tab.playing = true;
    });
    contents.on('media-paused', () => { if (tab.view === view) tab.playing = false; });
    let pendingVisit: { url: string; status: number } | undefined;
    let iconRevision = 0;
    let iconTimer: ReturnType<typeof setTimeout> | undefined;
    let declaredIcons: string[] = [];
    const scheduleIcon = (urls: string[]) => {
      if (!currentView() || extensionId) return;
      const page = httpUrl(contents.getURL());
      if (!page) return;
      const revision = ++iconRevision;
      clearTimeout(iconTimer);
      iconTimer = setTimeout(() => {
        if (!currentView() || revision !== iconRevision) return;
        void siteIcon(contents, page, urls).then(icon => {
          if (icon && currentView() && revision === iconRevision && httpUrl(tab.url)?.origin === page.origin &&
            httpUrl(contents.getURL())?.origin === page.origin && tab.favicon !== icon) {
            tab.favicon = icon;
            this.update(owner);
          }
        }).catch(() => { /* Navigation can dispose the icon's document. */ });
      }, urls.length ? 80 : 350);
    };
    contents.once('destroyed', () => clearTimeout(iconTimer));
    contents.on('did-navigate', (_event, url, status) => {
      if (!allow(url)) return;
      ++iconRevision;
      declaredIcons = [];
      clearTimeout(iconTimer);
      tab.favicon = undefined;
      if (tab.pausedMediaOrigin !== httpUrl(url)?.origin) tab.pausedMediaOrigin = undefined;
      tab.temporarySound = false;
      tab.access = freshAccess(httpUrl(url)?.origin);
      tab.blocked = 0;
      tab.domains = undefined;
      tab.embedded = undefined;
      tab.url = local?.display(url) ?? url;
      this.setSound(owner, tab);
      pendingVisit = { url, status };
      tab.title = (contents.getTitle() || httpUrl(url)?.hostname || tab.title).slice(0, 220);
      const destination = zoomKey(owner, tab);
      tab.zoom = this.pageZoom.read(destination, destination?.id === zoomSite?.id ? tab.zoom : 100);
      zoomSite = destination;
      contents.setZoomMode('isolated');
      contents.setZoomFactor(tab.zoom / 100);
      this.persist(owner);
      this.update(owner);
    });
    contents.on('did-finish-load', () => {
      if (!currentView()) return;
      if (!tab.favicon) scheduleIcon(declaredIcons);
      if (this.options.hiddenTestWindow && contents.isOffscreen() && view.getVisible()) contents.invalidate();
      if (
        !owner.privateMode &&
        !tab.isolated &&
        !extensionId &&
        pendingVisit &&
        pendingVisit.url === contents.getURL() &&
        pendingVisit.status >= 200 &&
        pendingVisit.status < 400
      ) {
        this.visit(owner, tab);
      }
      pendingVisit = undefined;
    });
    contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
      if (!mainFrame || !allow(url)) return;
      if (owner.mini?.tab===tab && meetingSite(tab.url)!==meetingSite(url)) this.endMini(owner);
      tab.url = local?.display(url) ?? url;
      this.persist(owner);
      this.update(owner);
    });
    contents.on('page-title-updated', (_event, title) => {
      if (!currentView()) return;
      tab.title = title.trim().slice(0, 220) || tab.title;
      this.persist(owner);
      this.update(owner);
    });
    contents.on('page-favicon-updated', (_event, favicons) => {
      declaredIcons = favicons.slice(0, 12).filter(icon => icon.length <= 32768);
      scheduleIcon(declaredIcons);
    });
    contents.on('found-in-page', (_event, result) => {
      if (!currentView() || result.requestId !== tab.findRequest) return;
      tab.findResult = { activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches };
      this.update(owner);
    });
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      if (!mainFrame || code === -3 || !allow(url) || tab.error?.startsWith('Navigation blocked by HaGeZi TIF')) return;
      const secureFailure = tab.secureUpgrade;
      tab.error = secureFailure
        ? `The HTTPS upgrade failed (${description}).`
        : `The page could not load (${description}).`;
      this.layout(owner);
      this.update(owner);
    });
    contents.on('render-process-gone', () => {
      if (owner.closed || tab.view !== view) return;
      if (owner.mini?.tab===tab) this.endMini(owner);
      if (tab.parked) return this.discardPage(owner, tab);
      tab.access = undefined;
      tab.crashed = true;
      tab.error = 'This tab stopped responding. Reload to restore the address.';
      this.layout(owner);
      this.update(owner);
    });
    contents.on('enter-html-full-screen', () => {
      // The disposable offscreen window cannot take native focus. Exercise the
      // same page layout there while leaving the Windows window hidden.
      const requiresNativeFocus = !this.options.hiddenTestWindow;
      if (tab.id !== owner.activeId || !view.getVisible() || (requiresNativeFocus && !owner.window.isFocused())) {
        if (!contents.isDestroyed())
          void contents
            .executeJavaScriptInIsolatedWorld(1001, [
              {
                code: 'document.fullscreenElement && document.exitFullscreen().catch(() => undefined)',
              },
            ])
            .catch(() => undefined);
        return;
      }
      owner.fullscreenId = tab.id;
      if (requiresNativeFocus) owner.window.setFullScreen(true);
      this.layout(owner);
      this.update(owner);
    });
    contents.on('leave-html-full-screen', () => {
      if (owner.fullscreenId !== tab.id) return;
      owner.fullscreenId = undefined;
      if (!this.options.hiddenTestWindow) owner.window.setFullScreen(false);
      this.layout(owner);
      this.update(owner);
    });
    this.layout(owner);
    if (tab.url) void contents.loadURL(local?.href ?? tab.url).catch(() => undefined);
  }

  private visit(owner: BrowserOwner, tab: Tab) {
    const url = sessionNavigationUrl(tab.url);
    if (!url) return;
    const snapshot = { profileId: owner.profileId, url, title: tab.title, privateMode: false };
    void Promise.resolve()
      .then(() => this.options.onVisit?.(snapshot))
      .catch(() => undefined);
  }

  private popup(owner: BrowserOwner, opener: Tab, details: Electron.HandlerDetails): WindowOpenHandlerResponse {
    if (opener.isolated) {
      const url = httpUrl(details.url);
      if (url && owner.activeId === opener.id && owner.window.isFocused() && !details.postBody)
        this.navigate(owner, url.href);
      return { action: 'deny' };
    }
    const blank = details.url === 'about:blank';
    const dest = httpUrl(details.url);
    const origin = httpUrl(opener.url);
    if ((!dest && !blank) || !origin || owner.closed || !opener.view?.getVisible() || !owner.window.isFocused())
      return { action: 'deny' };
    const scriptedPopup =
      details.disposition === 'other' ||
      details.disposition === 'default' ||
      /(?:^|,)\s*(?:popup|height|width)\b/iu.test(details.features);
    if (blank || scriptedPopup || details.disposition === 'new-window' || details.postBody) {
      if ((dest && dest.protocol !== 'https:') || origin.protocol !== 'https:' || owner.popups.size >= 5)
        return { action: 'deny' };
      const title = dest?.origin ?? origin.origin;
      const position = owner.window.getBounds();
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          title,
          width: 630,
          height: 720,
          x: position.x + 56,
          y: position.y + 48,
          frame: true,
          show: false,
          autoHideMenuBar: true,
          webPreferences: remotePreferences(owner.session),
        },
        createWindow: (createdOptions) => {
          const popup = new BrowserWindow({
            ...createdOptions,
            parent: owner.window,
            show: false,
            title,
            webPreferences: remotePreferences(owner.session),
          });
          const contents = popup.webContents;
          this.sites.set(contents.id, { owner, contents });
          owner.popups.set(contents.id, { window: popup, openerId: opener.id });
          const popupId = contents.id;
          popup.on('closed', () => {
            owner.popups.delete(popupId);
            this.sites.delete(popupId);
          });
          popup.on('page-title-updated', (event) => event.preventDefault());
          contents.on('did-navigate', (_event, url) => popup.setTitle(httpUrl(url)?.origin ?? title));
          contents.setWindowOpenHandler(() => ({ action: 'deny' }));
          this.guardContents(owner, contents, (url) => httpUrl(url)?.protocol === 'https:');
          popup.show();
          return contents;
        },
      };
    }
    if (dest && owner.tabs.length < maxTabs) {
      const target = this.createTab(owner, dest.href, details.disposition === 'background-tab');
      const source = opener.view?.webContents;
      const next = target.view?.webContents;
      if (!owner.privateMode && source && next && !source.isDestroyed() && !next.isDestroyed()) {
        const frames = source.mainFrame.framesInSubtree.filter(
          (frame) => !frame.detached && frame.url === details.referrer.url,
        );
        if (frames.length === 1) {
          this.extensionMenus.emitCompat(owner.session, 'webNavigation.onCreatedNavigationTarget', [
            {
              sourceTabId: source.id,
              sourceFrameId: frames[0].parent ? frames[0].frameTreeNodeId : 0,
              tabId: next.id,
              url: dest.href,
              timeStamp: Date.now(),
            },
          ]);
        }
      }
    }
    return { action: 'deny' };
  }

  private leavePageFullscreen(owner: BrowserOwner) {
    if (!owner.fullscreenId) return;
    const contents = this.current(owner, owner.fullscreenId).view?.webContents;
    owner.fullscreenId = undefined;
    if (contents && !contents.isDestroyed())
      void contents
        .executeJavaScriptInIsolatedWorld(1001, [
          {
            code: 'document.fullscreenElement && document.exitFullscreen().catch(() => undefined)',
          },
        ])
        .catch(() => undefined);
    if (!this.options.hiddenTestWindow) owner.window.setFullScreen(false);
  }

  private async contextMenu(owner: BrowserOwner, tab: Tab, params: Electron.ContextMenuParams) {
    const page = tab.view?.webContents;
    if (!page || page.isDestroyed() || owner.closed || owner.switching) return;
    const profileId = owner.profileId;
    const activeId = owner.activeId;
    const address = page.getURL();
    const url = tab.url;
    const access = tab.access;
    const frame = params.frame;
    const frameUrl = frame?.url;
    const valid = () => !owner.closed && !owner.window.isDestroyed() && !owner.switching &&
      owner.profileId === profileId && owner.activeId === activeId && !tab.parked &&
      tab.view?.webContents === page && tab.view.getVisible() && !page.isDestroyed() &&
      tab.access === access && !access?.navigating && tab.url === url && page.getURL() === address &&
      (!frame || (!frame.isDestroyed() && !frame.detached && frame.url === frameUrl));
    const locale = dialogLocale(owner.window) ??
      await this.options.locale?.(owner.localeProfileId ?? profileId).catch(() => undefined) ?? 'en-US';
    if (!valid()) return;
    const web = !!httpUrl(address);
    const regular = !owner.privateMode && !owner.guestMode && !tab.isolated && !tab.extensionId;
    const template = pageMenu({
      window: owner.window, page, locale, web, regular, isolated: !!tab.isolated,
      activeTab: activeId === tab.id, canOpen: owner.tabs.length < maxTabs,
      canSplit: web && activeId === tab.id && !owner.fullscreenId,
      search: this.policy(owner).search, zoom: tab.zoom, valid,
      extensions: regular && web && params.formControlType !== 'input-password'
        ? this.extensionMenus.menuItems(owner.session, page, params) : [],
      open: (target, mode) => {
        if (mode === 'window' || mode === 'private')
          return this.openWindow({ url: target, privateMode: mode === 'private' || owner.privateMode, empty: true }, owner);
        if (owner.tabs.length >= maxTabs) return;
        const next = this.createTab(owner, target, mode === 'background' || mode === 'split',
          undefined, !!tab.isolated || mode === 'isolated');
        if (mode === 'split') {
          this.tabAction(owner, next, 'split', {});
          this.update(owner);
        }
      },
      copyClean: target => this.copyClean(owner, tab, target),
      saveLink: target => !tab.isolated && this.options.onDownload
        ? this.options.onDownload(this.scope(owner), { url: target }) : page.downloadURL(target),
      command: (command, payload) => this.options.notify(owner.shell.webContents, 'browser.command',
        { command, profileId, tabId: tab.id, ...payload }),
      tabAction: action => {
        this.tabAction(owner, tab, action, {});
        this.update(owner);
      },
    }, params);
    if (template.length) Menu.buildFromTemplate(template).popup({ window: owner.window });
  }

  private shortcut(owner: BrowserOwner, event: Electron.Event, input: Input, fromShell = false) {
    if (input.type !== 'keyDown' || input.isAutoRepeat || owner.closed || owner.switching) return;
    if (input.isComposing) return;
    const command = browserShortcut(input.key, input.control, input.alt, input.shift, input.meta);
    const active = this.current(owner);
    let action: (() => unknown) | undefined;
    const signal = (command: string) => () => {
      if (!this.options.hiddenTestWindow) owner.shell.webContents.focus();
      this.options.notify(owner.shell.webContents, 'browser.command', { command });
    };
    if (input.key === 'Escape' && owner.fullscreenId) action = () => this.leavePageFullscreen(owner);
    else if (command) {
      switch (command) {
        case 'mute': case 'duplicate': case 'fullscreen': case 'devtools': case 'zoom-in': case 'zoom-out': case 'zoom-reset':
          action = () => this.tabAction(owner, active, command, {});
          break;
        case 'reload': case 'hard-reload': action = () => this.reload(owner, active, command === 'hard-reload'); break;
        case 'back': case 'forward': action = () => this.go(owner, active, command); break;
        case 'reopen-tab': action = () => this.reopen(owner); break;
        case 'open-file': action = () => this.pickHtml(owner); break;
        case 'new-tab': action = () => { this.createTab(owner); signal('focus-address')(); }; break;
        case 'close-tab': action = fromShell ? signal(command) : () => this.requestTabClose(owner, active); break;
        case 'close-window': action = () => owner.window.close(); break;
        case 'next-tab': case 'previous-tab': action = () => {
          const from = owner.tabs.indexOf(active);
          this.focusTab(owner, owner.tabs[(from + (command === 'previous-tab' ? owner.tabs.length - 1 : 1)) % owner.tabs.length]);
        }; break;
        case 'new-window': case 'private-window': action = () => this.openWindow({ privateMode: command === 'private-window' }, owner); break;
        default: {
          if (command.startsWith('tab-')) {
            const position = Number(command.at(-1));
            const target = position === 9 ? owner.tabs.at(-1) : owner.tabs[position - 1];
            if (target) action = () => this.focusTab(owner, target);
          } else action = signal(command);
        }
      }
    }
    if (action) {
      event.preventDefault();
      try {
        void Promise.resolve(action()).catch(() => undefined);
        this.persist(owner);
        this.update(owner);
      } catch {
        this.update(owner);
      }
    }
  }

  private async requestTabClose(owner: BrowserOwner, tab: Tab) {
    if (this.closingTabs.has(tab)) return;
    const contents = tab.view?.webContents;
    if (!contents || !tab.url || tab.extensionId || tab.crashed) return this.closeTab(owner, tab);
    this.closingTabs.add(tab);
    try {
      const url = contents.getURL();
      // Chromium can ignore a second close while it is processing the first veto.
      // Keep that veto for immediate retries so they still require explicit consent.
      const prevented = (tab.closeVetoUntil ?? 0) > Date.now() || await new Promise<boolean>((resolve) => {
        const finish = (veto: boolean) => {
          contents.off('will-prevent-unload', blocked);
          contents.off('destroyed', closed);
          if (veto) tab.closeVetoUntil = Date.now() + 1000;
          resolve(veto);
        };
        const blocked = () => finish(true);
        const closed = () => finish(false);
        contents.once('will-prevent-unload', blocked);
        contents.once('destroyed', closed);
        contents.close({ waitForBeforeUnload: true });
      });
      if (!prevented) return;
      const current = () => !owner.closed && !owner.switching && owner.tabs.includes(tab) &&
        tab.view?.webContents === contents && !contents.isDestroyed() && contents.getURL() === url;
      const locale = await this.options.locale?.(owner.profileId);
      if (!current()) return;
      const text = locale === 'tr'
        ? ['Bu sekme kapatılsın mı?', 'Kaydedilmemiş değişiklikler kaybolabilir.', 'İptal', 'Sekmeyi kapat']
        : locale === 'sv'
          ? ['Stäng fliken?', 'Osparade ändringar kan gå förlorade.', 'Avbryt', 'Stäng flik']
          : ['Close this tab?', 'Unsaved changes may be lost.', 'Cancel', 'Close tab'];
      const { response } = await appDialogs.showMessageBox(owner.window, {
        type: 'warning', message: text[0], detail: text[1], buttons: text.slice(2), defaultId: 0, cancelId: 0,
      });
      if (response === 1 && current()) this.closeTab(owner, tab);
    } finally {
      this.closingTabs.delete(tab);
    }
  }

  private closeTab(owner: BrowserOwner, tab: Tab, remember = true) {
    const index = owner.tabs.indexOf(tab);
    if (index < 0) return;
    if (owner.fullscreenId === tab.id) this.leavePageFullscreen(owner);
    clearTimeout(tab.pauseTimer);
    if (remember && !tab.isolated && !tab.extensionId && tab.url) {
      const saved = storedTab(tab);
      const address = !owner.privateMode && sessionNavigationUrl(tab.url);
      if (address && address !== saved.url) this.reopenUrls.set(saved, address);
      owner.recent = [saved, ...owner.recent].slice(0, maxClosed);
    }
    if (owner.splitId === tab.id) owner.splitId = undefined;
    this.destroyTab(owner, tab);
    owner.tabs.splice(index, 1);
    if (!owner.tabs.length) owner.tabs.push(blankTab());
    if (owner.activeId === tab.id) {
      const source = owner.tabs.find((item) => item.id === tab.homeSourceId);
      this.focusTab(owner, source ?? owner.tabs[Math.min(index, owner.tabs.length - 1)]);
    }
    this.layout(owner);
    this.persist(owner);
    this.update(owner);
  }

  private reopen(owner: BrowserOwner, id?: unknown) {
    if (id !== undefined && typeof id !== 'string') throw new Error('Invalid closed tab identifier.');
    const index = id === undefined ? 0 : owner.recent.findIndex((tab) => tab.id === id);
    if (index < 0 || index >= owner.recent.length) return;
    if (owner.tabs.length >= maxTabs) throw new Error('Tab limit reached.');
    const [tab] = owner.recent.splice(index, 1);
    this.createTab(owner, this.reopenUrls.get(tab) ?? tab.url, false, tab);
  }

  private go(owner: BrowserOwner, tab: Tab, direction: 'back' | 'forward') {
    if (direction === 'back' && tab.homeSourceId && owner.tabs.some((item) => item.id === tab.homeSourceId)) {
      this.closeTab(owner, tab, false);
      return;
    }
    const history = liveContents(tab)?.navigationHistory;
    if (direction === 'back' && history?.canGoBack()) history.goBack();
    if (direction === 'forward' && history?.canGoForward()) history.goForward();
  }

  private reload(owner: BrowserOwner, tab: Tab, ignoreCache = false) {
    if (tab.crashed) this.destroyTab(owner, tab);
    if (!tab.view) return this.ensureView(owner, tab);
    tab.error = undefined;
    if (ignoreCache) tab.view.webContents.reloadIgnoringCache();
    else tab.view.webContents.reload();
    this.layout(owner);
  }

  private tabAction(owner: BrowserOwner, tab: Tab, action: unknown, args: Record<string, unknown>) {
    const contents = tab.view?.webContents;
    switch (action) {
      case 'meeting-mini':
        if (owner.mini?.tab===tab) this.focusTab(owner,tab);
        else if (tab.id===owner.activeId && owner.tabs.length<maxTabs && this.startMini(owner,tab,true))
          this.createTab(owner);
        break;
      case 'duplicate':
        if (tab.extensionId) throw new Error('Open another extension action from Extension Hub.');
        this.createTab(owner, tab.url, false, { ...storedTab(tab), id: randomUUID(), url: tab.url }, !!tab.isolated);
        break;
      case 'pin':
        tab.pinned = !tab.pinned;
        break;
      case 'mute': {
        const origin = httpUrl(contents?.getURL())?.origin;
        const rules = this.protection.profile(
          tab.isolated ?? owner.profileId,
          !!tab.isolated || owner.privateMode,
        ).rules;
        if (origin && rules[origin]?.sound === 'block') tab.temporarySound = !tab.temporarySound;
        else tab.muted = !tab.muted;
        this.setSound(owner, tab);
        break;
      }
      case 'group':
        setMembership(owner.tabs, tab, args.group === '' || args.group === null ? undefined : labelValue(args.group));
        break;
      case 'style-tabs':
        styleTabs(owner.tabs, tab, args);
        break;
      case 'ungroup':
        if (tab.group) {
          const name = tab.group;
          for (const item of owner.tabs) if (item.group === name) { item.group = undefined; item.tabColor = undefined; }
        }
        break;
      case 'reorder': {
        const index = integer(args.index, 'tab order', 0, owner.tabs.length - 1);
        moveTab(owner.tabs, tab, index);
        break;
      }
      case 'split': {
        const active = this.current(owner);
        if (tab.id === owner.activeId || !httpUrl(tab.url) || !httpUrl(active.url))
          throw new Error('Select a second web tab to split.');
        owner.splitId = tab.id;
        this.ensureView(owner, tab);
        break;
      }
      case 'unsplit':
        owner.splitId = undefined;
        break;
      case 'vertical':
        owner.vertical = !owner.vertical;
        break;
      case 'zoom-in':
      case 'zoom-out':
      case 'zoom-reset': {
        const next = action === 'zoom-reset' ? 100 :
          Math.max(50, Math.min(250, tab.zoom + (action === 'zoom-in' ? 10 : -10)));
        const key = zoomKey(owner, tab);
        if (key) this.pageZoom.save(key, next);
        tab.zoom = next;
        contents?.setZoomFactor(next / 100);
        if (key) {
          for (const other of this.windows.values()) {
            if (other.closed || other.switching || other.profileId !== owner.profileId) continue;
            for (const peer of other.tabs) {
              if (peer === tab || zoomKey(other, peer)?.id !== key.id) continue;
              peer.zoom = next;
              liveContents(peer)?.setZoomFactor(next / 100);
              if (other !== owner && other.activeId === peer.id) this.update(other);
            }
          }
        }
        break;
      }
      case 'devtools':
        if (contents && httpUrl(tab.url) && tab.id === owner.activeId) contents.openDevTools({ mode: 'detach' });
        break;
      case 'fullscreen':
        if (owner.fullscreenId) this.leavePageFullscreen(owner);
        else owner.window.setFullScreen(!owner.window.isFullScreen());
        break;
      case 'window-minimize':
        owner.window.minimize();
        break;
      case 'window-maximize':
        owner.window.isMaximized() ? owner.window.unmaximize() : owner.window.maximize();
        break;
      case 'window-close':
        owner.window.close();
        break;
      default:
        throw new Error('Unsupported tab action.');
    }
    this.layout(owner);
  }

  private async switchWorkspace(owner: BrowserOwner, next: Workspace) {
    if (owner.workspaceId === next.id) return;
    if (this.profileMeta(next.profileId).archived) throw new Error('Restore this profile before opening it.');
    const existing = [...this.windows.values()].find(
      (window) => window.primary && !window.closed && window.workspaceId === next.id,
    );
    if (existing) {
      await this.openWindow({ workspaceId: existing.workspaceId, reuse: true }, owner);
      return;
    }
    const shared = !owner.privateMode && owner.profileId === next.profileId &&
      !next.isolated && !this.workspace(owner.workspaceId).isolated;
    const arrangement: LiveArrangement = (shared && owner.parked.get(next.id)) || this.arrangement(owner, next);
    const requiredSession = session.fromPartition(`persist:sapifortis-${next.profileId}`);
    this.persist(owner);
    this.recovery.record(owner, 'workspace');
    if (owner.profileId!==next.profileId && !owner.privateMode &&
        ![...this.windows.values()].some(w=>w!==owner && !w.closed && w.profileId===owner.profileId))
      this.options.onLastProfileWindow?.(owner.profileId,this.syncTabs(owner.profileId));
    owner.switching = true;
    this.options.onAgentBoundary?.(owner.shell.webContents);
    this.leavePageFullscreen(owner);
    this.sidePanels.forgetWindow(owner.window.id);
    if (shared) {
      owner.parked.delete(next.id);
      this.parkWorkspace(owner);
    } else {
      this.clearParked(owner);
      for (const tab of owner.tabs) this.destroyTab(owner, tab);
    }
    this.extensions.forgetOwner(owner.shell.webContents.id);
    owner.session = requiredSession;
    owner.workspaceId = next.id;
    owner.profileId = next.profileId;
    owner.recoveryEnabled = this.recoveryEnabled(next);
    owner.tabs = arrangement.tabs.length ? collectGroups(arrangement.tabs) : [blankTab()];
    owner.recent = arrangement.recent;
    owner.vertical = arrangement.vertical;
    owner.activeId = owner.tabs.find((tab) => tab.id === arrangement.activeId)?.id ?? owner.tabs[0].id;
    owner.splitId = owner.tabs.find((tab) => tab.id !== owner.activeId && tab.id === arrangement.splitId)?.id;
    for (const tab of owner.tabs) {
      if (!tab.parked) continue;
      tab.parked = false;
      this.setSound(owner, tab);
    }
    this.layout(owner);
    try {
      await this.setupSession(owner);
    } finally {
      owner.switching = false;
    }
    if (owner.closed) return;
    if (owner.primary) this.rememberWorkspace(owner);
    owner.window.setTitle(this.profileWindowTitle(owner.profileId));
    if (owner.splitId) this.ensureView(owner, this.current(owner, owner.splitId));
    this.focusTab(owner, this.current(owner));
    this.recovery.checkpoint(owner);
    this.update(owner);
  }

  private async recoveryAction(owner: BrowserOwner, args: Record<string, unknown>) {
    const { profileId, workspaceId } = owner;
    if (!owner.recoveryEnabled || owner.privateMode || this.current(owner).isolated ||
      (args.profileId !== undefined && args.profileId !== profileId))
      throw new Error('Session recovery is available in regular profiles.');
    switch (args.op) {
      case 'list':
        break;
      case 'save':
        this.recovery.record(owner, 'saved', args.name);
        break;
      case 'remove':
      case 'dismiss':
        this.recovery.update(profileId, args.id, args.op);
        break;
      case 'restore': {
        // Resolve every address from this profile's trusted entries. The shell only selects indices.
        const { tabs, active, interrupted } = this.recovery.select(profileId, args.id, args.indices);
        const newWindow = optionalBool(args.newWindow, 'new window');
        const target = newWindow
          ? this.browserWindow((await this.openWindow({ workspaceId, empty: true }, owner)).id)
          : owner;
        if (!target || target.closed || target.switching || target.profileId !== profileId || !target.recoveryEnabled)
          throw new Error('This recovery entry is no longer available.');
        const current = this.current(target);
        const empty = target.tabs.length === 1 && !current.url && !current.isolated && !current.view &&
          !current.group && !current.pinned && !current.homeSourceId;
        if (!empty && target.tabs.length + tabs.length > maxTabs) throw new Error('Tab limit reached.');
        if (empty) target.tabs = tabs;
        else target.tabs.push(...tabs);
        this.focusTab(target, tabs[active]);
        this.persist(target);
        if (interrupted && this.recovery.list(profileId).some(entry => entry.id === args.id)) {
          this.recovery.update(profileId, args.id, 'dismiss');
        }
        break;
      }
      default:
        throw new Error('Unsupported recovery action.');
    }
    if (args.op !== 'list') {
      for (const item of this.windows.values()) if (item.profileId === profileId) this.update(item);
    }
    return this.recovery.list(profileId);
  }

  private async workspaceAction(owner: BrowserOwner, action: string, args: Record<string, unknown>) {
    if (owner.privateMode) throw new Error('Workspaces require a regular window.');
    if (action === 'switch') await this.switchWorkspace(owner, this.workspace(args.id));
    else if (action === 'create') {
      const next = addWorkspace(
        this.workspaces,
        args.label,
        optionalBool(args.isolated, 'workspace isolation'),
        owner.profileId,
      );
      this.replaceWorkspaces([...this.workspaces, next]);
      await this.switchWorkspace(owner, next);
    } else if (action === 'rename') {
      const entry = this.workspace(args.id);
      this.replaceWorkspaces(
        this.workspaces.map((workspace) =>
          workspace.id === entry.id ? { ...workspace, label: labelValue(args.label) } : workspace,
        ),
      );
    } else if (action === 'remove') {
      const entry = this.workspace(args.id);
      if (
        (entry.isolated &&
          (this.db.get(`profile-ui:${entry.id}`) !== undefined ||
            this.workspaces.some((item) => item.profileId === entry.id && item.id !== entry.id))) ||
        (entry.profileId === sharedProfile &&
          this.workspaces.filter((item) => item.profileId === sharedProfile).length === 1)
      ) {
        throw new Error('This workspace is required by its browser profile.');
      }
      if (
        this.workspaces.length <= 1 ||
        [...this.windows.values()].some((item) => !item.privateMode && item.workspaceId === entry.id)
      ) {
        throw new Error('Switch every open window to another workspace before removing it.');
      }
      const { response } = await appDialogs.showMessageBox(owner.window, {
        type: 'warning',
        buttons: ['Cancel', 'Remove workspace'],
        defaultId: 0,
        cancelId: 0,
        message: dialogText(owner.window, `Remove “${entry.label}” and its saved tab arrangement?`, `“${entry.label}” çalışma alanı ve kayıtlı sekme düzeni kaldırılsın mı?`, `Ta bort arbetsytan ”${entry.label}” och dess sparade fliklayout?`),
        detail: dialogText(owner.window, 'Profile site data remains in its profile.', 'Site verileri profilde kalır.', 'Webbplatsdata finns kvar i profilen.'),
      });
      if (
        response === 1 &&
        this.owns(owner.shell.webContents) &&
        this.workspaces.includes(entry) &&
        ![...this.windows.values()].some((item) => !item.privateMode && item.workspaceId === entry.id)
      ) {
        const remaining = this.workspaces.filter((workspace) => workspace.id !== entry.id);
        const active = this.lastWorkspace === entry.id ? remaining[0].id : this.lastWorkspace;
        this.db.write([
          ['workspaces', remaining],
          [`tabs:${entry.id}`, undefined],
          ['active-workspace', active],
        ]);
        this.workspaces = remaining;
        this.lastWorkspace = active;
        for (const item of this.windows.values()) this.clearParked(item, entry.id);
      }
    } else if (action !== 'list') throw new Error('Unsupported workspace action.');
    for (const item of this.windows.values()) if (!item.privateMode) this.update(item);
    return {
      activeId: owner.workspaceId,
      workspaces: this.workspaces.filter((item) => item.profileId === owner.profileId),
    };
  }

  private replaceWorkspaces(workspaces: Workspace[]) {
    this.db.set('workspaces', workspaces);
    this.workspaces = workspaces;
  }

  private rememberWorkspace(owner: BrowserOwner) {
    if (
      this.lastWorkspace === owner.workspaceId &&
      this.db.get(`profile-last:${owner.profileId}`) === owner.workspaceId
    )
      return;
    this.db.write([
      ['active-workspace', owner.workspaceId],
      [`profile-last:${owner.profileId}`, owner.workspaceId],
    ]);
    this.lastWorkspace = owner.workspaceId;
  }

  private activateWindow(owner: BrowserOwner) {
    this.rememberWorkspace(owner);
    if (!this.options.hiddenTestWindow) {
      if (owner.window.isMinimized()) owner.window.restore();
      owner.window.show();
      owner.window.focus();
    }
  }

  private profileMeta(id: string) {
    const value = this.db.get(`profile-ui:${id}`);
    const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const color = profileColors.find((item) => item === row.color) ?? 'blue';
    return { color, archived: id !== sharedProfile && row.archived === true };
  }

  private profileWindowTitle(id: string) {
    const label =
      id === sharedProfile
        ? this.db.get('default-profile-label')
        : this.workspaces.find((item) => item.id === id)?.label;
    return typeof label === 'string' && label ? `Sapifortis Browser · ${label}` : 'Sapifortis Browser';
  }

  private profiles() {
    const shared = this.workspaces.find(({ profileId }) => profileId === sharedProfile);
    const label = this.db.get('default-profile-label');
    const startup = this.db.get('startup-profile');
    return [
      ...(shared ? [{ id: sharedProfile, label: typeof label === 'string' ? label : '', workspaceId: shared.id }] : []),
      ...this.workspaces
        .filter(({ isolated }) => isolated)
        .map(({ profileId, label, id }) => ({ id: profileId, label, workspaceId: id })),
    ].map((profile) => {
      const recent = this.db.get(`profile-last:${profile.id}`);
      return {
        ...profile,
        ...this.profileMeta(profile.id),
        startup: startup === profile.id,
        activeWorkspaceId:
          this.workspaces.find((item) => item.id === recent && item.profileId === profile.id)?.id ??
          profile.workspaceId,
        windows: [...this.windows.values()].filter(
          (window) => !window.privateMode && !window.closed && window.profileId === profile.id,
        ).length,
      };
    });
  }

  private async profileAction(owner: BrowserOwner, action: string, args: Record<string, unknown>) {
    if (owner.privateMode) throw new Error('Profiles require a regular window.');
    if (action === 'guest') {
      await this.openWindow({ guestMode: true }, owner);
      return;
    }
    const pickColor = (value: unknown, fallback: ProfileColor) => {
      if (value === undefined) return fallback;
      const color = profileColors.find((item) => item === value);
      if (!color) throw new Error('Choose an available profile color.');
      return color;
    };
    if (action === 'create') {
      const workspace = addWorkspace(this.workspaces, args.label, true);
      const color = pickColor(args.color, 'blue');
      const next = [...this.workspaces, workspace];
      this.db.write([
        ['workspaces', next],
        [`profile-ui:${workspace.id}`, { color, archived: false }],
      ]);
      this.workspaces = next;
      try {
        await this.options.initializeProfile?.(workspace.profileId, owner.profileId);
        await this.openWindow({ workspaceId: workspace.id, reuse: true }, owner);
      } finally {
        for (const item of this.windows.values()) this.update(item);
      }
      return undefined;
    }
    if (action === 'startup' && args.id === null) {
      this.db.set('startup-profile', undefined);
      for (const item of this.windows.values()) this.update(item);
      return;
    }
    const profile = this.profiles().find(({ id }) => id === args.id);
    if (!profile) throw new Error('This browser profile is unavailable.');
    if (action === 'open') {
      if (profile.archived) throw new Error('Restore this profile before opening it.');
      const windows = [...this.windows.values()].filter(
        (item) => !item.closed && !item.privateMode && item.profileId === profile.id,
      );
      const existing =
        windows.find((item) => item.workspaceId === profile.activeWorkspaceId) ??
        windows.find((item) => item.primary) ??
        windows[0];
      if (existing) this.activateWindow(existing);
      else await this.openWindow({ workspaceId: profile.activeWorkspaceId, reuse: true }, owner);
      return;
    } else if (action === 'rename') {
      const label = labelValue(args.label);
      const color = pickColor(args.color, profile.color);
      const next =
        profile.id === sharedProfile
          ? this.workspaces
          : this.workspaces.map((item) => (item.id === profile.workspaceId ? { ...item, label } : item));
      this.db.write([
        profile.id === sharedProfile ? ['default-profile-label', label] : ['workspaces', next],
        [`profile-ui:${profile.id}`, { color, archived: profile.archived }],
      ]);
      this.workspaces = next;
      for (const item of this.windows.values())
        if (item.profileId === profile.id) item.window.setTitle(this.profileWindowTitle(profile.id));
    } else if (action === 'startup') {
      if (profile.archived) throw new Error('Restore this profile before opening it.');
      this.db.set('startup-profile', profile.id);
    } else if (action === 'archive' || action === 'restore') {
      if (profile.id === sharedProfile || profile.windows)
        throw new Error('Close the profile windows before archiving this profile.');
      this.db.write([
        [`profile-ui:${profile.id}`, { color: profile.color, archived: action === 'archive' }],
        ...(action === 'archive' && profile.startup ? [['startup-profile', undefined] as [string, unknown]] : []),
      ]);
    }
    for (const item of this.windows.values()) this.update(item);
    return undefined;
  }

  private revokeExtension(profileId: string, id: string) {
    const partition = [...this.windows.values()].find(
      (owner) => owner.profileId === profileId && !owner.closed,
    )?.session;
    if (partition) {
      this.extensionDebugger.revoke({ session: partition, extensionId: id });
      this.extensionMenus.unload(partition, id);
      this.sidePanels.revoke(profileId, partition, id);
    }
    for (const owner of this.windows.values()) {
      if (owner.profileId !== profileId || owner.closed) continue;
      for (const tab of [...owner.tabs]) {
        if (tab.extensionId === id) this.closeTab(owner, tab, false);
      }
    }
  }

  private async extensionsAction(owner: BrowserOwner, action: string, args: Record<string, unknown>) {
    if (action === 'store') {
      const url = webStoreListing(args.url).href;
      return { id: this.createTab(owner, url).id, capability: 'listing-only' };
    }
    if (owner.privateMode) {
      if (action === 'list') return [];
      throw new Error('Extension administration requires a regular persistent profile.');
    }
    const context = this.scope(owner);
    const shell = owner.shell.webContents;
    const recheck = () =>
      this.owns(shell) &&
      !owner.switching &&
      owner.profileId === context.profileId &&
      owner.session === context.session;
    if (action === 'forgetDebuggerSite') {
      const {id, origin} = args;
      if (!recheck() || typeof id !== 'string' || typeof origin !== 'string') throw new Error('Invalid site permission.');
      this.extensions.setDebuggerAccess(context.profileId, context.session, id, origin);
      this.extensionDebugger.revoke({session: context.session, extensionId: id}, origin);
      return;
    }
    if (action === 'command') {
      const contents = context.activeContents;
      const { id, name } = args;
      const manifest = typeof id === 'string' && this.extensions.runtimeManifest(owner.profileId, owner.session, id);
      if (
        !contents ||
        typeof id !== 'string' ||
        typeof name !== 'string' ||
        !manifest ||
        !manifest.commands.includes(name) ||
        !(await this.extensionMenus.dispatchCommand(owner.session, id, name, contents))
      ) {
        throw new Error('Open a regular web tab to run an available extension command.');
      }
      return;
    }
    if (action === 'open') {
      const page = this.extensions.actionPage(context.profileId, context.session, args.id, args.surface);
      if (args.surface === 'sidebar') {
        if (page.launchCommand) {
          const tab = this.current(owner);
          const request=owner.panelRequest=(owner.panelRequest??0)+1;
          const selection=owner.agentSelection;
          if (!tab.url) this.ensureView(owner, tab, true);
          const contents = context.activeContents;
          const target = this.sidePanelWindow(owner);
          // The publisher command toggles. An explicit Open must never close an existing panel.
          if (this.sidePanels.state(target)?.extensionId !== page.id) {
            if (!contents) {
              throw new Error('Open a regular web tab to run an available extension command.');
            }
            // ChatGPT registers its toggle before finishing the initial per-tab options.
            // Its action behavior is set last. Do not race that initialization or replay the toggle.
            const panelReady = page.launchCommand === 'open-codex-side-panel'
              ? () => this.sidePanels.opensOnAction(context.session, page.id) : undefined;
            if (!(await this.extensionMenus.dispatchCommand(owner.session, page.id, page.launchCommand, contents, true, panelReady))) {
              throw new Error('The extension command is unavailable. Try opening the side panel again.');
            }
          }
          const started=Date.now();
          const deadline = started + 7500;
          let selected=false, recovered=false;
          while (Date.now() < deadline) {
            if (!recheck() || request!==owner.panelRequest || selection!==owner.agentSelection ||
                owner.activeId !== tab.id || contents !== context.activeContents ||
                !this.extensions.running(context.profileId, context.session, page.id)) {
              throw new Error('The active tab or extension changed while opening the side panel.');
            }
            if (this.sidePanels.documentReady(target, page.id)) return { id: page.id };
            const current=this.sidePanels.state(target);
            selected ||= !!current;
            // Never replay a publisher toggle. If the worker did not select a panel,
            // use the already enabled extension-local page, just like a chrome open.
            if (!selected && !recovered && Date.now()-started>=3500 && owner.viewport.width>=minimumExtensionArea && owner.viewport.height>0) {
              recovered=true;
              try { this.sidePanels.openFromChrome(target,page.id); }
              catch { /* The worker may still be configuring its tab-specific path. */ }
            }
            await wait(50);
          }
          if (!selected) throw new Error('The extension did not select an enabled side panel. Try again after startup.');
          if (!this.sidePanels.state(target)?.visible) throw new Error('The extension side panel is hidden. Widen the window or try again.');
          throw new Error('The extension side panel document did not become ready.');
        }
        this.sidePanels.openFromChrome(this.sidePanelWindow(owner), page.id);
        return { id: page.id };
      }
      const tab = this.createTab(owner);
      tab.url = page.url;
      tab.title = page.name;
      tab.extensionId = page.id;
      this.ensureView(owner, tab);
      this.layout(owner);
      if (!this.options.hiddenTestWindow) liveContents(tab)?.focus();
      this.update(owner);
      return { id: tab.id };
    }
    if (action === 'closeSidePanel') {
      owner.panelRequest=(owner.panelRequest??0)+1;
      this.sidePanels.closeFromChrome(this.sidePanelWindow(owner));
      return this.state(owner);
    }
    return this.extensions.handle(action, args, { ...context, ownerId: shell.id, recheck });
  }

  async handle(sender: WebContents, fullAction: string, payload?: unknown): Promise<unknown> {
    const owner = this.owner(sender);
    const args = requestFields(payload);
    const tab = this.current(owner);
    if (fullAction === 'browser.state') return this.state(owner);
    if (fullAction === 'browser.viewport') {
      const viewport = {
        x: integer(args.x, 'viewport x', 0, 16384),
        y: integer(args.y, 'viewport y', 0, 16384),
        width: integer(args.width, 'viewport width', 0, 16384),
        height: integer(args.height, 'viewport height', 0, 16384),
      };
      const extensionWidth = args.extensionWidth === undefined ? undefined : integer(args.extensionWidth, 'extension width', 280, 16384);
      const splitRatio = args.splitRatio === undefined ? undefined : integer(args.splitRatio, 'split ratio', 2500, 7500);
      owner.overlay = optionalBool(args.overlay, 'chrome overlay');
      owner.extensionWidth = extensionWidth;
      owner.splitRatio = splitRatio;
      owner.viewport = viewport;
      this.layout(owner);
      return undefined;
    }
    if (owner.switching) throw new Error('Wait for the browser workspace to finish opening.');
    if (fullAction.startsWith('browser.workspaces.')) return this.workspaceAction(owner, fullAction.slice(19), args);
    if (fullAction.startsWith('browser.profiles.'))
      return this.profileAction(owner, fullAction.slice('browser.profiles.'.length), args);
    if (fullAction.startsWith('extensions.')) return this.extensionsAction(owner, fullAction.slice(11), args);
    switch (fullAction) {
      case 'browser.performance':
        return this.performance.report(owner, args);
      case 'browser.recovery':
        return this.recoveryAction(owner, args);
      case 'browser.security':
        return this.securityAction(owner, tab, args);
      case 'browser.isolate':
        this.createTab(owner, '', false, undefined, true);
        break;
      case 'browser.open': {
        const url =
          args.url === undefined || args.url === '' ? '' : addressDestination(args.url, this.policy(owner).search).href;
        this.createTab(owner, url, optionalBool(args.background, 'background tab'), undefined, !!tab.isolated && !!url);
        break;
      }
      case 'browser.select':
        this.focusTab(owner, this.tab(owner, args.id));
        break;
      case 'browser.close':
        await this.requestTabClose(owner, this.tab(owner, args.id));
        break;
      case 'browser.navigate': {
        const file = localHtml(typeof args.url === 'string' ? args.url.trim() : undefined);
        if (file) this.ingress(owner, file.href);
        else this.navigate(owner, addressDestination(args.url, this.policy(owner).search).href);
        break;
      }
      case 'browser.back':
        this.go(owner, tab, 'back');
        break;
      case 'browser.forward':
        this.go(owner, tab, 'forward');
        break;
      case 'browser.stop':
        liveContents(tab)?.stop();
        break;
      case 'browser.reload':
        this.reload(owner, tab, optionalBool(args.hard, 'hard reload'));
        break;
      case 'browser.home':
        if (tab.url) this.createTab(owner, '', false, undefined, !!tab.isolated).homeSourceId = tab.id;
        break;
      case 'browser.reopen':
        this.reopen(owner, args.id);
        break;
      case 'browser.find': {
        if (typeof args.text !== 'string' || args.text.length > 512)
          throw new Error('Find requires at most 512 characters.');
        const contents = tab.view?.webContents;
        if (args.text && contents) {
          const findNext = args.text === tab.lastFind;
          tab.findRequest = contents.findInPage(args.text, {
            forward: args.forward === undefined || optionalBool(args.forward, 'find direction'),
            findNext,
          });
          tab.lastFind = args.text;
        } else {
          contents?.stopFindInPage('clearSelection');
          tab.lastFind = undefined;
          tab.findResult = undefined;
          tab.findRequest = undefined;
        }
        break;
      }
      case 'browser.reader': {
        const contents = tab.view?.webContents;
        if (!contents || !httpUrl(tab.url)) throw new Error('Open a web page to use Reader.');
        return readArticle(
          contents,
          () =>
            this.owns(sender) && !owner.switching && tab === this.current(owner) && contents === tab.view?.webContents,
          args.continuation,
        );
      }
      case 'browser.tabAction':
        this.tabAction(owner, args.id === undefined ? tab : this.tab(owner, args.id), args.action, args);
        break;
      case 'browser.window':
        await this.openWindow({ privateMode: optionalBool(args.privateMode, 'private window') }, owner);
        return undefined;
      case 'browser.sitePolicy': {
        const current = this.policy(owner);
        const next: ProfilePolicy = { ...current, exceptionOrigins: new Set(current.exceptionOrigins) };
        if (args.mode === 'off' || args.mode === 'only' || args.mode === 'prefer') next.mode = args.mode;
        else if (args.mode !== undefined) throw new Error('Invalid HTTPS policy.');
        if (
          args.search === 'google' ||
          args.search === 'bing' ||
          args.search === 'duckduckgo' ||
          args.search === 'brave'
        )
          next.search = args.search;
        else if (args.search !== undefined) throw new Error('Invalid search provider.');
        if (args.exception !== undefined) {
          const url = httpUrl(tab.url);
          if (!url) throw new Error('Open a website to change its exception.');
          url.protocol = 'http:';
          if (optionalBool(args.exception, 'site exception')) {
            if (next.exceptionOrigins.size >= 100 && !next.exceptionOrigins.has(url.origin))
              throw new Error('Site exception limit reached.');
            next.exceptionOrigins.add(url.origin);
          } else next.exceptionOrigins.delete(url.origin);
        }
        const result = this.storePolicy(owner, next);
        this.update(owner);
        return result;
      }
      default:
        throw new Error('Unsupported browser action.');
    }
    if (owner.closed) return undefined;
    this.persist(owner);
    this.update(owner);
    return this.state(owner);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.performance.dispose();
    for (const owner of [...this.windows.values()]) {
      this.persist(owner);
      this.recovery.record(owner, 'session');
      if (!owner.window.isDestroyed()) owner.window.destroy();
    }
    this.protection.flush();
    this.extensions.dispose();
    this.extensionDebugger.dispose();
    this.sidePanels.dispose();
    for (const [partition, listener] of this.sessionDownloadListeners) partition.off('will-download', listener);
    this.sessionDownloadListeners.clear();
    this.extensionMenus.dispose();
    this.db.close();
  }
}
