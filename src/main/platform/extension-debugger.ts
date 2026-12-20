import { appDialogs } from './app-dialog';
import type { BaseWindow, Session, WebContents } from 'electron';
import { fields } from './workspaces';
import { documentState, transition, webDestination } from './agent-navigation';

export interface DebuggerTarget {
  window: BaseWindow;
  contents: WebContents;
  active: boolean;
  navigate(url:string):void;
  fixture?:boolean;
}

export interface DebuggerCaller { session: Session; extensionId: string; contents?: WebContents }

type Access = 'read' | 'control';
interface Host {
  access(caller: DebuggerCaller): {authority: object; grants: Map<string, Access>} | undefined;
  remember(caller: DebuggerCaller, origin: string, mode: Access): void;
  locale(caller: DebuggerCaller): Promise<string>;
  target(caller: DebuggerCaller, tabId?: number): DebuggerTarget | undefined;
  approved(caller: DebuggerCaller): boolean;
  event(caller: DebuggerCaller, name: 'onEvent' | 'onDetach', args: unknown[]): void;
}

interface Attachment {
  caller: DebuggerCaller;
  tabId: number;
  contents: WebContents;
  origin: string;
  interactive: boolean;
  sessions: Map<string, string | undefined>;
  cleanup(): void;
}

const readableCommands = new Set([
  'Accessibility.enable', 'Accessibility.getFullAXTree',
  'DOM.getDocument', 'DOM.describeNode', 'DOM.getBoxModel', 'DOM.getContentQuads', 'DOM.getNodeForLocation',
  'DOMSnapshot.captureSnapshot', 'Page.getFrameTree', 'Page.getLayoutMetrics', 'Page.captureScreenshot',
]);
const interactiveCommands = new Set([
  'Page.enable', 'Page.disable', 'Page.createIsolatedWorld', 'Page.setLifecycleEventsEnabled',
  'DOM.getFrameOwner', 'DOM.resolveNode', 'DOM.scrollIntoViewIfNeeded',
  'Runtime.enable', 'Runtime.evaluate', 'Runtime.callFunctionOn', 'Runtime.releaseObject',
  'Emulation.setFocusEmulationEnabled',
  'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText', 'Input.synthesizeScrollGesture', 'Target.setAutoAttach',
]);
const readableEvents = new Set(['Accessibility.loadComplete', 'Accessibility.nodesUpdated']);
const interactiveEvents = new Set([
  'Page.frameAttached', 'Page.frameDetached', 'Page.frameNavigated', 'Page.frameStartedLoading',
  'Page.frameStoppedLoading', 'Page.navigatedWithinDocument', 'Page.domContentEventFired', 'Page.loadEventFired',
  'Page.lifecycleEvent', 'Runtime.executionContextCreated', 'Runtime.executionContextDestroyed',
  'Runtime.executionContextsCleared', 'Target.attachedToTarget', 'Target.detachedFromTarget',
]);

const editingKeys = new Map<string, number>([
  ['Backspace', 8], ['Tab', 9], ['Enter', 13], ['Shift', 16], ['Control', 17], ['Escape', 27],
  ['PageUp', 33], ['PageDown', 34], ['End', 35], ['Home', 36], ['ArrowLeft', 37], ['ArrowUp', 38],
  ['ArrowRight', 39], ['ArrowDown', 40], ['Delete', 46], ['Unidentified', 0],
]);

function isTextKey(key: unknown, vk: unknown) {
  if (typeof key !== 'string' || typeof vk !== 'number' || !Number.isInteger(vk)) return false;
  if (editingKeys.has(key)) return vk === 0 || vk === editingKeys.get(key);
  // Sequential Unicode input uses zero. Physical typing uses space, digits, letters, numpad or punctuation.
  return /^[^\p{Cc}]$/u.test(key) && (vk === 0 || vk === 32 || (vk >= 48 && vk <= 57) ||
    (vk >= 65 && vk <= 90) || (vk >= 96 && vk <= 111) || (vk >= 186 && vk <= 192) || (vk >= 219 && vk <= 222));
}

// Ctrl is limited to document editing. Match the physical key too so that an
// unrelated shortcut can't be disguised as an editing gesture.
function editingChord(key: unknown, code: unknown, vk: unknown, modifiers: unknown) {
  if (modifiers !== 2 && modifiers !== 10) return false;
  if (key === 'Control') return vk === 17 && (code === 'ControlLeft' || code === 'ControlRight');
  if (key === 'Shift') return vk === 16 && (code === 'ShiftLeft' || code === 'ShiftRight');
  if (typeof key !== 'string') return false;
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Backspace','Delete'].includes(key))
    return code === key && editingKeys.get(key) === vk && !(modifiers === 10 && key === 'Delete');
  const letter = key.toUpperCase();
  return (letter === 'Z' || (modifiers === 2 && (letter === 'A' || letter === 'Y'))) &&
    vk === letter.charCodeAt(0) && code === 'Key' + letter;
}

function validateKeyEvent(params: Record<string, unknown>) {
  const {type, key, modifiers = 0, windowsVirtualKeyCode: vk = 0, commands = []} = params;
  if (typeof type !== 'string' || !['rawKeyDown','keyDown','char','keyUp'].includes(type) ||
      !isTextKey(key, vk) ||
      (modifiers !== 0 && modifiers !== 8 && !editingChord(key,params.code,vk,modifiers)) ||
      (modifiers === 8 && key === 'Delete') ||
      [params.text, params.unmodifiedText].some(value => value !== undefined &&
        (typeof value !== 'string' || /(?![\t\n\r])\p{Cc}/u.test(value))) ||
      params.isSystemKey || params.nativeVirtualKeyCode !== undefined ||
      !Array.isArray(commands) || commands.length > 1 ||
      commands.some(command => command !== 'insertParagraph' && command !== 'insertTab' &&
        !(command === 'selectAll' && modifiers === 2 && params.code === 'KeyA' && vk === 65))) {
    throw new Error('Unsupported keyboard input for this tab.');
  }
}

function forgetSession(entry: Attachment, id: string) {
  entry.sessions.delete(id);
  for (const [child, parent] of entry.sessions) if (parent === id) forgetSession(entry, child);
}

function tabTarget(value: unknown, allowSession: boolean) {
  const { tabId, targetId, extensionId, sessionId } = fields(value);
  if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 1 ||
    targetId !== undefined || extensionId !== undefined ||
    (sessionId !== undefined && (!allowSession || typeof sessionId !== 'string' || !sessionId))) {
    throw new Error('The debugger requires a single Sapifortis web tab.');
  }
  return { tabId, sessionId };
}

function webOrigin(url: string) {
  const parsed = URL.parse(url);
  return parsed && ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : undefined;
}

function prompt(locale: string, name: string, origin: string) {
  if (locale === 'tr') return {
    message: name + ' bu sekmeyi inceleyebilsin mi?',
    detail: origin + '\nSalt okuma, sayfa inceleme ve ekran görüntüsü almaya izin verir. Denetim ayrıca betik çalıştırmaya, gömülü içerikleri okumaya, tıklamaya, yazmaya ve form göndermeye izin verir. Kayıtlı izinleri Uzantılar bölümünden kaldırabilirsiniz.',
    checkboxLabel: 'Bu site için seçimimi hatırla (gelecekteki sekmeler dahil)',
    buttons: ['İptal', 'Salt okuma', 'Denetime izin ver'],
  };
  if (locale === 'sv') return {
    message: 'Vill du låta ' + name + ' granska den här fliken?',
    detail: origin + '\nLäsbehörighet tillåter granskning och skärmbilder. Styrning tillåter även skript, läsning av inbäddade ramar, klick, textinmatning och att skicka formulär. Återkalla sparade behörigheter under Tillägg.',
    checkboxLabel: 'Kom ihåg mitt val för den här webbplatsen även i framtida flikar',
    buttons: ['Avbryt', 'Endast läsning', 'Tillåt styrning'],
  };
  return {
    message: 'Allow ' + name + ' to inspect this tab?',
    detail: origin + '\nRead only allows page inspection and screenshots. Control also allows running scripts, reading embedded frames, clicking and entering text, including submitting forms. Revoke saved permissions in Extensions.',
    checkboxLabel: 'Remember my choice for this site, including future tabs',
    buttons: ['Cancel', 'Read only', 'Allow control of this tab'],
  };
}

export class ExtensionDebugger {
  private readonly moves = new Map<number,{entry:Attachment;abort:AbortController}>();
  private readonly attached = new Map<number, Attachment>();
  private readonly pending = new Map<number, {caller: DebuggerCaller; origin: string; revoked: boolean}>();

  constructor(private readonly host: Host) {}

  private sameCaller(entry: Attachment, caller: DebuggerCaller) {
    return entry.caller.extensionId === caller.extensionId && entry.caller.session === caller.session;
  }

  private current(entry: Attachment) {
    const target = this.host.target(entry.caller, entry.tabId);
    return this.host.approved(entry.caller) && !entry.contents.isDestroyed() &&
      target?.contents === entry.contents && (!entry.interactive || target.active) &&
      webOrigin(entry.contents.getURL()) === entry.origin;
  }

  private async attach(caller: DebuggerCaller, tabId: number, protocolVersion: unknown) {
    if (protocolVersion !== '1.3' && protocolVersion !== '1.2' && protocolVersion !== '1.1' && protocolVersion !== undefined) {
      throw new Error('The debugger protocol version is unsupported.');
    }
    const target = this.host.target(caller, tabId);
    const origin = target && webOrigin(target.contents.getURL());
    // Chrome clients distinguish an existing attachment from denied access.
    const existing = this.attached.get(tabId);
    if (existing && target?.active && existing.contents === target.contents &&
        this.sameCaller(existing, caller) && this.current(existing) && target.contents.debugger.isAttached()) {
      throw new Error(`Another debugger is already attached to the tab with id: ${tabId}.`);
    }
    if (!target?.active || !origin || target.contents.isLoadingMainFrame() || this.moves.has(tabId) || target.contents.debugger.isAttached() || this.pending.has(tabId)) {
      throw new Error('Select an available website tab before starting the extension debugger.');
    }
    const { contents, window } = target;
    const revision = documentState(contents).revision;
    const extension = caller.session.extensions.getExtension(caller.extensionId);
    if (!extension) throw new Error('The extension is no longer active.');
    const access = this.host.access(caller);
    if (!access) throw new Error('No active debugger permission.');
    const prior = access.grants.get(origin);
    const pending = {caller, origin, revoked: false};
    this.pending.set(tabId,pending);
    try {
      const response = prior ? {response: prior === 'control' ? 2 : 1, checkboxChecked: false}
        : await appDialogs.showMessageBox(window, {
          type: 'warning', title: 'Extension debugger',
          ...prompt(await this.host.locale(caller),extension.name,origin),
          checkboxChecked: false, defaultId: 0, cancelId: 0, noLink: true,
        });
      const fresh = this.host.target(caller, tabId);
      const interactive = response.response === 2;
      if (pending.revoked || revision !== documentState(contents).revision || this.host.access(caller)?.authority !== access.authority ||
        (!interactive && response.response !== 1) || !fresh?.active || fresh.contents !== contents || window.isDestroyed() ||
        !this.host.approved(caller) || contents.isDestroyed() || webOrigin(contents.getURL()) !== origin ||
        contents.debugger.isAttached()) {
        throw new Error('The extension debugger was not authorized for this tab.');
      }
      contents.debugger.attach(protocolVersion ?? '1.3');
      if (response.checkboxChecked) {
        try {
          this.host.remember(caller,origin,interactive ? 'control' : 'read');
        } catch (error) {
          contents.debugger.detach();
          throw error;
        }
      }
      const stop = () => this.release(tabId, 'target_closed');
      const detached = () => this.release(tabId, 'canceled_by_user', false);
      const navigating = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
        if (details.isMainFrame && !details.isSameDocument) this.release(tabId, 'target_closed');
      };
      const message = (_event: Electron.Event, name: string, payload: unknown, sessionId?: string) => {
        const entry = this.attached.get(tabId);
        if (!entry || (sessionId && !entry.sessions.has(sessionId)) ||
          !(readableEvents.has(name) || (entry.interactive && interactiveEvents.has(name))) || !this.current(entry)) return;
        if (name === 'Target.attachedToTarget' || name === 'Target.detachedFromTarget') {
          const data = payload as { sessionId?: string; targetInfo?: { type?: string } };
          if (!data?.sessionId) return;
          if (name === 'Target.attachedToTarget') {
            if (data.targetInfo?.type !== 'iframe' || entry.sessions.has(data.sessionId)) return;
            entry.sessions.set(data.sessionId, sessionId);
          } else {
            if (!entry.sessions.has(data.sessionId)) return;
            forgetSession(entry, data.sessionId);
          }
        }
        this.host.event(caller, 'onEvent', [sessionId ? { tabId, sessionId } : { tabId }, name, payload]);
      };
      contents.once('destroyed', stop);
      contents.once('render-process-gone', stop);
      contents.on('did-start-navigation', navigating);
      contents.debugger.on('detach', detached);
      contents.debugger.on('message', message);
      this.attached.set(tabId, {
        caller, tabId, contents, origin, interactive, sessions: new Map(),
        cleanup: () => {
          if (contents.isDestroyed()) return;
          contents.removeListener('destroyed', stop);
          contents.removeListener('render-process-gone', stop);
          contents.removeListener('did-start-navigation', navigating);
          contents.debugger.removeListener('detach', detached);
          contents.debugger.removeListener('message', message);
        },
      });
    } finally {
      this.pending.delete(tabId);
    }
  }

  private async navigate(entry:Attachment, raw:unknown) {
    const {caller,tabId,contents} = entry;
    const target=this.host.target(caller,tabId);
    const access=this.host.access(caller);
    const params=fields(raw);
    if (!target?.active || !access || Object.keys(params).length!==1 || !Object.hasOwn(params,'url') ||
        this.moves.has(tabId)) throw Error('Invalid navigation request.');
    const destination=webDestination(params.url,target.fixture);
    const abort=new AbortController();
    this.moves.set(tabId,{entry,abort});
    const valid=()=>{
      const now=this.host.target(caller,tabId);
      return !!now?.active && now.contents===contents && this.host.approved(caller) &&
        this.host.access(caller)?.authority===access.authority && !abort.signal.aborted;
    };
    try {
      if (destination.origin!==entry.origin && !access.grants.has(destination.origin)) {
        const locale=await this.host.locale(caller);
        const buttons=locale==='tr'?['İptal','Siteyi aç']:locale==='sv'?['Avbryt','Öppna webbplats']:['Cancel','Open site'];
        const choice=await appDialogs.showMessageBox(target.window,{type:'question',title:'Sapifortis Browser',
          message:caller.session.extensions.getExtension(caller.extensionId)?.name ?? 'Extension',
          detail:entry.origin+' → '+destination.origin,buttons,defaultId:0,cancelId:0,noLink:true});
        if (choice.response!==1) throw Error('Navigation denied.');
      }
      if (!valid() || this.attached.get(tabId)!==entry) throw Error('The debugger target changed.');
      const tree=await contents.debugger.sendCommand('Page.getFrameTree');
      if (!valid() || this.attached.get(tabId)!==entry) throw Error('The debugger target changed.');
      await transition(contents,destination,()=>target.navigate(destination.href),valid,abort.signal,target.fixture);
      return {frameId:tree.frameTree.frame.id};
    } finally { this.moves.delete(tabId); }
  }

  async invoke(caller: DebuggerCaller, method: string, args: unknown[]) {
    if (!this.host.approved(caller)) throw new Error('The extension debugger permission was not approved.');
    if (method === 'getTargets') {
      const target = this.host.target(caller);
      if (!target?.active || !webOrigin(target.contents.getURL())) return [];
      const { contents } = target;
      return [{ id: String(contents.id), tabId: contents.id, type: 'page', attached: contents.debugger.isAttached(),
        url: contents.getURL(), title: contents.getTitle() }];
    }
    const { tabId, sessionId } = tabTarget(args[0], method === 'sendCommand');
    if (method === 'attach') return this.attach(caller, tabId, args[1]);
    const entry = this.attached.get(tabId);
    // Report disconnects only before dispatch. A command already sent may have side effects.
    if (!entry) throw new Error(`Debugger is not attached to the tab with id: ${tabId}.`);
    if (!this.sameCaller(entry, caller) || !this.current(entry)) {
      throw new Error('This extension does not own a debugger session for the tab.');
    }
    // A successful explicit detach is acknowledged by the method result. Reserve
    // onDetach for involuntary disconnects, including user cancellation.
    if (method === 'detach') return this.release(tabId, 'explicit');
    const command = args[1];
    if (sessionId && !entry.sessions.has(sessionId)) throw new Error('Unknown iframe session.');
    if (method==='sendCommand' && entry.interactive && command==='Page.navigate' && !sessionId && args.length===3)
      return this.navigate(entry,args[2]);
    if (method !== 'sendCommand' || typeof command !== 'string' ||
      !(readableCommands.has(command) || (entry.interactive && interactiveCommands.has(command)))) {
      throw new Error(entry.interactive ? 'This debugger command is unavailable.' : 'This debugger command is unavailable in the read-only tab session.');
    }
    let params = args[2] === undefined ? {} : fields(args[2]);
    if (JSON.stringify(params).length > (entry.interactive ? 262144 : 8192)) throw new Error('Debugger parameters exceed the session limit.');
    if (command === 'Input.dispatchKeyEvent') validateKeyEvent(params);
    if (command === 'Emulation.setFocusEmulationEnabled') {
      if (sessionId || typeof params.enabled !== 'boolean') throw new Error('Expected a tab focus flag.');
      params = { enabled: params.enabled };
    }
    if (command === 'Target.setAutoAttach') {
      if (params.flatten !== true || params.waitForDebuggerOnStart !== false || typeof params.autoAttach !== 'boolean') {
        throw new Error('Only flattened, non-pausing iframe sessions are supported.');
      }
      params = { autoAttach: params.autoAttach, flatten: true, waitForDebuggerOnStart: false, filter: [{ type: 'iframe', exclude: false }] };
    }
    if (command === 'Page.createIsolatedWorld' && (params.grantUniveralAccess || params.grantUniversalAccess)) {
      throw new Error('Universal access is unavailable.');
    }
    const result = await entry.contents.debugger.sendCommand(command, params, sessionId);
    if (this.attached.get(tabId) !== entry || !this.current(entry)) throw new Error('The debugger target changed.');
    return result;
  }

  deactivate(tabId: number) {
    this.moves.get(tabId)?.abort.abort();
    if (this.attached.get(tabId)?.interactive) this.release(tabId, 'canceled_by_user');
  }

  release(tabId: number, reason: 'target_closed' | 'canceled_by_user' | 'explicit' = 'target_closed', disconnect = true) {
    const entry = this.attached.get(tabId);
    if (!entry) return;
    this.attached.delete(tabId);
    entry.cleanup();
    if (disconnect && !entry.contents.isDestroyed() && entry.contents.debugger.isAttached()) entry.contents.debugger.detach();
    if (reason !== 'explicit' && this.host.approved(entry.caller)) this.host.event(entry.caller, 'onDetach', [{ tabId }, reason]);
  }

  revoke(caller: DebuggerCaller, origin?: string) {
    for (const {entry,abort} of this.moves.values()) if (this.sameCaller(entry,caller)) abort.abort();
    for (const request of this.pending.values()) {
      if (request.caller.session === caller.session && request.caller.extensionId === caller.extensionId &&
          (!origin || origin === request.origin)) request.revoked = true;
    }
    for (const [id, entry] of this.attached)
      if (this.sameCaller(entry, caller) && (!origin || origin === entry.origin)) this.release(id);
  }

  dispose() {
    for (const {abort} of this.moves.values()) abort.abort();
    for (const request of this.pending.values()) request.revoked = true;
    for (const id of this.attached.keys()) this.release(id);
  }
}
