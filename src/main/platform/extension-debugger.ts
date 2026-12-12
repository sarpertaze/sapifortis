import { dialog } from 'electron';
import type { BaseWindow, Session, WebContents } from 'electron';
import { fields } from './workspaces';

export interface DebuggerTarget {
  window: BaseWindow;
  contents: WebContents;
  active: boolean;
}

export interface DebuggerCaller { session: Session; extensionId: string; contents?: WebContents }

interface Host {
  target(caller: DebuggerCaller, tabId?: number): DebuggerTarget | undefined;
  approved(caller: DebuggerCaller): boolean;
  event(caller: DebuggerCaller, name: 'onEvent' | 'onDetach', args: unknown[]): void;
}

interface Attachment {
  caller: DebuggerCaller;
  tabId: number;
  contents: WebContents;
  origin: string;
  cleanup(): void;
}

const readableCommands = new Set([
  'Accessibility.enable', 'Accessibility.getFullAXTree',
  'DOM.getDocument', 'DOM.describeNode', 'DOM.getBoxModel', 'DOM.getContentQuads', 'DOM.getNodeForLocation',
  'DOMSnapshot.captureSnapshot', 'Page.getFrameTree', 'Page.getLayoutMetrics', 'Page.captureScreenshot',
]);
const readableEvents = new Set(['Accessibility.loadComplete', 'Accessibility.nodesUpdated']);

function tabTarget(value: unknown) {
  const { tabId, targetId, extensionId, sessionId } = fields(value);
  if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 1 ||
    targetId !== undefined || extensionId !== undefined || sessionId !== undefined) {
    throw new Error('The debugger requires a single Sapifortis web tab.');
  }
  return tabId;
}

function webOrigin(url: string) {
  const parsed = URL.parse(url);
  return parsed && ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : undefined;
}

export class ExtensionDebugger {
  private readonly attached = new Map<number, Attachment>();
  private readonly pending = new Set<number>();

  constructor(private readonly host: Host) {}

  private sameCaller(entry: Attachment, caller: DebuggerCaller) {
    return entry.caller.extensionId === caller.extensionId && entry.caller.session === caller.session;
  }

  private current(entry: Attachment) {
    return this.host.approved(entry.caller) && !entry.contents.isDestroyed() &&
      this.host.target(entry.caller, entry.tabId)?.contents === entry.contents &&
      webOrigin(entry.contents.getURL()) === entry.origin;
  }

  private async attach(caller: DebuggerCaller, tabId: number, protocolVersion: unknown) {
    if (protocolVersion !== '1.3' && protocolVersion !== '1.2' && protocolVersion !== '1.1' && protocolVersion !== undefined) {
      throw new Error('The debugger protocol version is unsupported.');
    }
    const target = this.host.target(caller, tabId);
    const origin = target && webOrigin(target.contents.getURL());
    if (!target?.active || !origin || target.contents.debugger.isAttached() || this.pending.has(tabId)) {
      throw new Error('Select an available website tab before starting the extension debugger.');
    }
    const { contents, window } = target;
    const extension = caller.session.extensions.getExtension(caller.extensionId);
    if (!extension) throw new Error('The extension is no longer active.');
    this.pending.add(tabId);
    try {
      const response = await dialog.showMessageBox(window, {
        type: 'warning', title: 'Extension debugger', message: `Allow ${extension.name} to inspect this tab?`,
        detail: `${origin}\nThe extension can read the current page structure and capture its visible contents.`,
        buttons: ['Cancel', 'Allow this tab'], defaultId: 0, cancelId: 0, noLink: true,
      });
      const fresh = this.host.target(caller, tabId);
      if (response.response !== 1 || !fresh?.active || fresh.contents !== contents || window.isDestroyed() ||
        !this.host.approved(caller) || contents.isDestroyed() || webOrigin(contents.getURL()) !== origin ||
        contents.debugger.isAttached()) {
        throw new Error('The extension debugger was not authorized for this tab.');
      }
      contents.debugger.attach(protocolVersion ?? '1.3');
      const stop = () => this.release(tabId, 'target_closed');
      const detached = () => this.release(tabId, 'canceled_by_user', false);
      const navigating = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
        if (details.isMainFrame && !details.isSameDocument) this.release(tabId, 'target_closed');
      };
      const message = (_event: Electron.Event, name: string, payload: unknown, sessionId?: string) => {
        const entry = this.attached.get(tabId);
        if (entry && !sessionId && readableEvents.has(name) && this.current(entry)) {
          this.host.event(caller, 'onEvent', [{ tabId }, name, payload]);
        }
      };
      contents.once('destroyed', stop);
      contents.once('render-process-gone', stop);
      contents.on('did-start-navigation', navigating);
      contents.debugger.on('detach', detached);
      contents.debugger.on('message', message);
      this.attached.set(tabId, {
        caller, tabId, contents, origin,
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

  async invoke(caller: DebuggerCaller, method: string, args: unknown[]) {
    if (!this.host.approved(caller)) throw new Error('The extension debugger permission was not approved.');
    if (method === 'getTargets') {
      const target = this.host.target(caller);
      if (!target?.active || !webOrigin(target.contents.getURL())) return [];
      const { contents } = target;
      return [{ id: String(contents.id), tabId: contents.id, type: 'page', attached: contents.debugger.isAttached(),
        url: contents.getURL(), title: contents.getTitle() }];
    }
    const tabId = tabTarget(args[0]);
    if (method === 'attach') return this.attach(caller, tabId, args[1]);
    const entry = this.attached.get(tabId);
    if (!entry || !this.sameCaller(entry, caller) || !this.current(entry)) {
      throw new Error('This extension does not own a debugger session for the tab.');
    }
    if (method === 'detach') return this.release(tabId, 'canceled_by_user');
    const command = args[1];
    if (method !== 'sendCommand' || typeof command !== 'string' || !readableCommands.has(command)) {
      throw new Error('This debugger command is unavailable in the read-only tab session.');
    }
    const params = args[2] === undefined ? {} : fields(args[2]);
    if (JSON.stringify(params).length > 8192) throw new Error('Debugger parameters exceed the session limit.');
    const result = await entry.contents.debugger.sendCommand(command, params);
    if (this.attached.get(tabId) !== entry || !this.current(entry)) throw new Error('The debugger target changed.');
    return result;
  }

  release(tabId: number, reason: 'target_closed' | 'canceled_by_user' = 'target_closed', disconnect = true) {
    const entry = this.attached.get(tabId);
    if (!entry) return;
    this.attached.delete(tabId);
    entry.cleanup();
    if (disconnect && !entry.contents.isDestroyed() && entry.contents.debugger.isAttached()) entry.contents.debugger.detach();
    if (this.host.approved(entry.caller)) this.host.event(entry.caller, 'onDetach', [{ tabId }, reason]);
  }

  revoke(caller: DebuggerCaller) {
    for (const [id, entry] of this.attached) if (this.sameCaller(entry, caller)) this.release(id);
  }

  dispose() {
    for (const id of this.attached.keys()) this.release(id);
  }
}
