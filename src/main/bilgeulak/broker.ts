import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { WebContents } from 'electron';
import { documentState } from '../platform/agent-navigation';
import { httpUrl } from '../platform/policy';

// A model can suggest one operation in this pilot. It cannot specify IDs or consent.
export const registry = {
  'settings.open': { adapter: 'panel', effect: 'display', scope: 'window', confirm: true },
  'help.open': { adapter: 'panel', effect: 'display', scope: 'window', confirm: true },
  'bookmarks.add_active': { adapter: 'library.addBookmark', effect: 'add', scope: 'active', confirm: true },
  'tabs.group_matching': { adapter: 'browser.tabAction', effect: 'group', scope: 'current_window', confirm: true },
  'tabs.close_many': { adapter: 'browser.close', effect: 'close', scope: 'current_window', confirm: true },
  'tabs.mute_many': { adapter: 'browser.tabAction', effect: 'mute', scope: 'current_window', confirm: true },
} as const;

type WindowScope = { scope: 'current_window' };
type Action =
  | { name: 'settings.open' | 'help.open' | 'bookmarks.add_active'; args: Record<string, never> }
  | { name: 'tabs.group_matching'; args: WindowScope & { query: string } }
  | { name: 'tabs.close_many'; args: WindowScope & ({ exclude_domains: ['youtube.com'] } | { exclude_active: true }) }
  | { name: 'tabs.mute_many'; args: WindowScope & { exclude_active: true } };
export type Proposal = { schema_version: 1; kind: 'action'; actions: [Action] };
export type Host = {
  owner: string;
  state(): Promise<unknown>;
  handle(action: string, payload: Record<string, unknown>): Promise<unknown>;
  open(panel: 'settings' | 'help'): Promise<boolean>;
  live?(): { profile: string; workspace: string; selection: number;
    tabs: { id: string; identity: object; page?: WebContents; url: string; active: boolean }[] };
};
type Target = { id: string; title: string; url: string };
type Tab = Target & { muted: boolean; pinned: boolean; group?: string; revision?: number; identity?: number; page?: number };
type Snapshot = { profileId: string; workspaceId: string; activeId: string; selection?: number; tabs: Tab[] };
export type Preview = {
  status: 'preview_only'; requestId: string; action: keyof typeof registry;
  targets: Target[]; kept: Target[]; expires: number; group?: string;
};
export type Refusal = {
  status: 'clarify' | 'unsupported' | 'no_change' | 'busy';
  reason: 'unclear_request' | 'unsupported_request' | 'no_matches' | 'protected_context'
    | 'invalid_proposal' | 'busy' | 'negated' | 'already_bookmarked' | 'no_exclusions';
};
export type Receipt = {
  requestId: string; status: 'success' | 'partial' | 'no_change' | 'failed' | 'unknown' | 'expired' | 'canceled';
  changed: number; kept: number; requested: number;
};
const controls = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u;
const scope = 'current_window';
const exceptActive = { scope, exclude_active: true } as const;
const proposal = (action: Action): Proposal => ({ schema_version: 1, kind: 'action', actions: [action] });
const youtube = () => proposal({ name: 'tabs.close_many', args: { scope, exclude_domains: ['youtube.com'] } });
const group = (query: string) => proposal({ name: 'tabs.group_matching', args: { scope, query } });
function validQuery(q: unknown): q is string {
  return typeof q === 'string' && q.length > 0 && q.length <= 64 && q === q.trim() &&
    !controls.test(q) && !/["“”]|<\||\|>/u.test(q);
}

// This allowlist checks the *original* request, even when an NMT/model proposal is available.
// Never extract commands from a page, a quoted instruction or a substring of a longer request.
export function interpret(text: string): Proposal | undefined {
  if (typeof text !== 'string' || text.length > 240 || controls.test(text)) return;
  const input = text.trim().replace(/[.!]$/u, '');
  if (/^(?:open (?:the )?(?:browser )?settings|(?:tarayıcı )?ayarlar(?:[ıi](?:nı)?)? aç|öppna (?:webbläsarens )?inställningar)$/iu.test(input))
    return proposal({ name: 'settings.open', args: {} });
  if (/^(?:open (?:the )?help(?: center)?|yardım(?: merkezini|ı)? aç|öppna hjälp(?:centret|centralen)?)$/iu.test(input))
    return proposal({ name: 'help.open', args: {} });
  if (/^(?:bookmark (?:this|the active|the current) (?:page|tab)|(?:bu|etkin) sayfayı (?:yer işaretlerine|yer imlerine) ekle|bokmärk (?:den här|denna|den aktuella) (?:sidan|fliken))$/iu.test(input))
    return proposal({ name: 'bookmarks.add_active', args: {} });
  const quoted = /^(?:group tabs matching|gruppera flikar som matchar) (?:"([^"]+)"|“([^”]+)”)$/iu.exec(input)
    ?? /^(?:"([^"]+)"|“([^”]+)”) (?:ile )?eşleşen sekmeleri grupla$/iu.exec(input);
  const query = quoted?.[1] ?? quoted?.[2];
  if (validQuery(query)) return group(query);
  if (/^(?:close (?:all|every) tabs? except youtube(?:\.com)?|youtube(?:\.com)? (?:dışındaki (?:tüm|bütün)|hariç (?:tüm|bütün)) sekmeleri kapat|stäng alla flikar (?:förutom|utom) youtube(?:\.com)?)$/iu.test(input))
    return youtube();
  if (/^(?:close all tabs except (?:the )?(?:active|current)(?: (?:one|tab))?|(?:etkin|aktif) sekme dışındaki (?:tüm|bütün) sekmeleri kapat|stäng alla flikar (?:förutom|utom) den aktiva(?: fliken)?)$/iu.test(input))
    return proposal({ name: 'tabs.close_many', args: exceptActive });
  if (/^(?:mute all tabs except (?:the )?(?:active|current)(?: (?:one|tab))?|(?:etkin|aktif) sekme dışındaki (?:tüm|bütün) sekmeleri sessize al|stäng av ljudet på alla flikar (?:förutom|utom) den aktiva(?: fliken)?)$/iu.test(input))
    return proposal({ name: 'tabs.mute_many', args: exceptActive });
}

export function validateProposal(json: string): Proposal {
  const invalid = () => { throw Error('invalid_proposal'); };
  if (typeof json !== 'string' || json.length > 1024 || /\p{Cs}/u.test(json)) return invalid();
  let parsed;
  try { parsed = JSON.parse(json); } catch { return invalid(); }
  const action = parsed?.actions?.[0];
  const args = action?.args;
  let expected: Proposal;
  switch (action?.name) {
    case 'settings.open': case 'help.open': case 'bookmarks.add_active':
      expected = proposal({ name: action.name, args: {} }); break;
    case 'tabs.close_many':
      expected = args?.exclude_active === true ? proposal({ name: action.name, args: exceptActive }) : youtube(); break;
    case 'tabs.mute_many':
      expected = proposal({ name: action.name, args: exceptActive }); break;
    case 'tabs.group_matching': {
      const q = args?.query;
      if (!validQuery(q)) return invalid();
      expected = group(q); break;
    }
    default: return invalid();
  }
  // JSON.parse collapses duplicate keys. Count the actual member tokens, skipping quoted data.
  const countKeys = (source: string) => [...source.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/gu)].filter(m => m[1]).length;
  if (!isDeepStrictEqual(parsed, expected) || countKeys(json) !== countKeys(JSON.stringify(expected))) return invalid();
  return expected;
}

const identities = new WeakMap<object, number>();
let nextId = 0;
function identity(item: object) {
  if (!identities.has(item)) identities.set(item, ++nextId);
  return identities.get(item);
}
async function read(host: Host): Promise<Snapshot> {
  const state = await host.state() as Snapshot & { privateMode: boolean; guestMode: boolean };
  const live = host.live?.();
  if (!host.owner || state.privateMode !== false || state.guestMode !== false || !state.profileId || !state.workspaceId ||
      !Array.isArray(state.tabs) || !state.tabs.length || state.tabs.length > 120 ||
      !state.tabs.some(t => t.id === state.activeId) || new Set(state.tabs.map(t => t.id)).size !== state.tabs.length ||
      (live && (live.profile !== state.profileId || live.workspace !== state.workspaceId ||
        live.tabs.find(t => t.active)?.id !== state.activeId))) throw Error('protected_context');
  const tabs = state.tabs.map((tab: Tab & { isolated?: boolean; crashed?: boolean; loading?: boolean }) => {
    const { id, title, url, pinned, muted, group } = tab;
    const current = live?.tabs.find(t => t.id === id);
    if (tab.isolated || tab.crashed || tab.loading || !id || typeof title !== 'string' || typeof url !== 'string' ||
        typeof pinned !== 'boolean' || typeof muted !== 'boolean' || (url && !httpUrl(url)) ||
        (live && (!current || current.url !== url)) || current?.page?.isDestroyed() || current?.page?.isLoadingMainFrame())
      throw Error('protected_context');
    return { id, title, url, pinned, muted, group, identity: current && identity(current.identity),
      page: current?.page?.id, revision: current?.page && documentState(current.page).revision };
  });
  return { profileId: state.profileId, workspaceId: state.workspaceId, activeId: state.activeId, selection: live?.selection, tabs };
}

function resolve(state: Snapshot, action: Action): Tab[] {
  const active = state.tabs.find(t => t.id === state.activeId)!;
  switch (action.name) {
    case 'settings.open': case 'help.open': return [];
    case 'bookmarks.add_active': return active.url ? [active] : [];
    case 'tabs.mute_many': return state.tabs.filter(t => t !== active && !t.muted && t.url);
    case 'tabs.group_matching': {
      const query = action.args.query;
      return state.tabs.filter(t => t.url && t.group !== query &&
        [t.title, t.url].some(field => field.toLowerCase().includes(query.toLowerCase())));
    }
    case 'tabs.close_many': {
      const activeOnly = 'exclude_active' in action.args;
      const isYoutube = (t: Tab) => /(?:^|\.)youtube\.com\.?$/iu.test(httpUrl(t.url)?.hostname ?? '');
      if (!activeOnly && !state.tabs.some(isYoutube)) return [];
      // Keep selection stable until the last native close, including beforeunload vetoes.
      return state.tabs.filter(t => !t.pinned && (activeOnly ? t !== active : !isYoutube(t)))
        .sort((a, b) => Number(a === active) - Number(b === active));
    }
  }
}

type Pending = { preview: Preview; snapshot: Snapshot; timer: NodeJS.Timeout; detach: () => void };
type Session = { owner: string; id: string; pending?: Pending; executing?: boolean; canceled?: boolean };
const target = ({ id, title, url }: Target): Target => ({ id, title, url });
const protectedContext: Refusal = { status: 'unsupported', reason: 'protected_context' };

export class Broker {
  // A second request may not piggyback on an outstanding approval or interrupt a native write.
  private current?: Session;

  clear(owner?: string) {
    const s = this.current;
    if (!s || (owner !== undefined && owner !== s.owner)) return;
    s.canceled = true;
    if (s.pending) {
      clearTimeout(s.pending.timer);
      s.pending.detach();
    }
    if (!s.executing) this.current = undefined;
  }

  cancel(requestId: string, owner: string): boolean {
    if (!this.current || this.current.id !== requestId || this.current.owner !== owner) return false;
    this.clear(owner);
    return true;
  }

  async preview(host: Host, text: string, modelJson?: string): Promise<Preview | Refusal> {
    if (this.current) return { status: 'busy', reason: 'busy' };
    const candidate = interpret(text);
    if (!candidate) {
      if (typeof text === 'string' && /(?:do not|don't|stäng inte|kapatma)/iu.test(text)) return { status: 'no_change', reason: 'negated' };
      return typeof text === 'string' && /(?:\btabs?\b|sekm|flik)/iu.test(text) &&
        /(?:\bclose\b|\bmute\b|\bgroup\b|kapat|grupla|sessize|stäng|gruppera)/iu.test(text)
        ? { status: 'clarify', reason: 'unclear_request' } : { status: 'unsupported', reason: 'unsupported_request' };
    }
    if (modelJson !== undefined) {
      try { if (!isDeepStrictEqual(candidate, validateProposal(modelJson))) throw Error(); }
      catch { return { status: 'unsupported', reason: 'invalid_proposal' }; }
    }
    const action = candidate.actions[0];
    const s: Session = { owner: host.owner, id: randomUUID() };
    this.current = s;
    try {
      const snapshot = await read(host);
      const targets = resolve(snapshot, action);
      const panel = registry[action.name].adapter === 'panel';
      if (!panel && !targets.length) {
        if (action.name === 'tabs.close_many' && 'exclude_domains' in action.args &&
            !snapshot.tabs.some(t => /(?:^|\.)youtube\.com\.?$/iu.test(httpUrl(t.url)?.hostname ?? '')))
          return { status: 'clarify', reason: 'no_exclusions' };
        return { status: 'no_change', reason: 'no_matches' };
      }
      if (action.name === 'bookmarks.add_active' && await host.handle('library.hasBookmark', { url: targets[0].url }) !== false)
        return { status: 'no_change', reason: 'already_bookmarked' };
      if (s.canceled) return protectedContext;
      const preview: Preview = {
        status: 'preview_only', requestId: s.id, action: action.name, targets: targets.map(target),
        kept: panel ? [] : snapshot.tabs.filter(t => !targets.includes(t)).map(target), expires: Date.now() + 120_000,
        ...(action.name === 'tabs.group_matching' ? { group: action.args.query } : {}),
      };
      const pages = host.live?.().tabs.flatMap(t => t.page ? [t.page] : []) ?? [];
      const invalidate = () => { if (this.current === s) this.clear(s.owner); };
      const navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
        if (event.isMainFrame) invalidate();
      };
      const detach = () => {
        for (const page of pages) {
          page.off('did-start-navigation', navigation);
          page.off('destroyed', invalidate);
        }
      };
      s.pending = { preview, snapshot, timer: setTimeout(invalidate, 120_000).unref(), detach };
      for (const page of pages) {
        page.on('did-start-navigation', navigation);
        page.on('destroyed', invalidate);
      }
      return structuredClone(preview);
    } catch { return protectedContext; }
    finally { if (!s.pending && this.current === s) this.current = undefined; }
  }

  async confirm(host: Host, requestId: string): Promise<Receipt> {
    const result: Receipt = { requestId, status: 'expired', changed: 0, kept: 0, requested: 0 };
    const s = this.current;
    if (!s?.pending || s.owner !== host.owner || s.id !== requestId || s.executing) return result;
    s.executing = true;
    // Native closes destroy pages too. From here re-read revisions between writes.
    s.pending.detach();
    const { preview, snapshot } = s.pending;
    const { targets, action, group } = preview;
    const panel = action === 'settings.open' || action === 'help.open';
    result.requested = panel ? 1 : targets.length;
    let dispatched = false;
    const stop = (status: Receipt['status']): Receipt => ({ ...result, status: result.changed ? 'partial' : status });
    try {
      if (action === 'bookmarks.add_active' && await host.handle('library.hasBookmark', { url: targets[0].url }) !== false)
        return stop('no_change');
      let expected = snapshot;
      for (let index = 0; index < result.requested; index++) {
        const before = await read(host);
        if (s.canceled) return stop('canceled');
        if (Date.now() >= preview.expires || !isDeepStrictEqual(expected, before)) return stop('expired');
        dispatched = true;
        if (panel) {
          if (await host.open(action === 'settings.open' ? 'settings' : 'help') !== true) return stop('unknown');
          result.changed = 1;
          break;
        }
        const { id, title, url } = targets[index];
        const bookmark = action === 'bookmarks.add_active';
        const close = action === 'tabs.close_many';
        let failed = false;
        try {
          await host.handle(registry[action].adapter, bookmark ? { title, url } : close ? { id }
            : group ? { id, action: 'group', group } : { id, action: 'mute' });
        } catch { failed = true; } // A lost reply is not proof that no mutation occurred.
        const after = await read(host);
        if (after.profileId !== before.profileId || after.workspaceId !== before.workspaceId) return { ...result, status: 'unknown' };
        const actual = after.tabs.find(t => t.id === id);
        const tab = before.tabs.find(t => t.id === id)!;
        const verified = bookmark ? await host.handle('library.hasBookmark', { url }) === true : close ? !actual
          : actual && actual.identity === tab.identity && actual.url === tab.url && (group ? actual.group === group : actual.muted);
        result.kept = preview.kept.filter(k => after.tabs.some(t => t.id === k.id && t.url === k.url)).length;
        if (!verified) return stop(failed ? 'failed' : 'no_change');
        result.changed++;
        if (close) before.tabs = before.tabs.filter(t => t !== tab);
        else if (group) tab.group = group;
        else if (!bookmark) tab.muted = true;
        if (close && id === before.activeId) {
          before.activeId = after.activeId;
          before.selection = after.selection;
        }
        if (!isDeepStrictEqual(before, after)) return stop('expired');
        if (failed && result.changed < result.requested) return stop('failed');
        expected = after;
        dispatched = false;
      }
      return { ...result, status: 'success' };
    } catch { return dispatched ? { ...result, status: 'unknown' } : stop('expired'); }
    finally { clearTimeout(s.pending.timer); this.current = undefined; }
  }
}
