import { randomUUID } from 'node:crypto';
import type { PlatformState } from './state-db';
import { httpUrl, websiteDisplayUrl } from './policy';
import { blankTab, labelValue, maxTabs, type StoredTab } from './workspaces';

type Kind = 'session' | 'window' | 'workspace' | 'interrupted' | 'saved';
type Page = Pick<StoredTab, 'url' | 'pinned' | 'muted' | 'zoom' | 'group'>;
export interface RecoveryEntry {
  id: string;
  kind: Kind;
  workspaceId: string;
  savedAt: number;
  name?: string;
  tabs: Page[];
  active: number;
}

interface Source {
  profileId: string;
  workspaceId: string;
  windowId: number;
  privateMode: boolean;
  recoveryEnabled: boolean;
  activeId: string;
  tabs: (StoredTab & { isolated?: string; extensionId?: string })[];
}

interface Profile {
  entries: RecoveryEntry[];
  live: Map<number, RecoveryEntry>;
  interrupted: Set<string>;
}

const limits = { saved: 16, session: 8, workspace: 16, window: 12, interrupted: 12 };
const recordKey = (profile: string) => 'recovery-v1:' + profile;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const unavailable = 'This recovery entry is no longer available.';
const full = 'Remove an older saved session to make room.';

// Recovery records contain no document titles, history state, form data, query or fragment.
export function safePage(page: Partial<Page>): Page | undefined {
  const url = httpUrl(page.url);
  if (!url || url.href.length > 4096) return;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch { return; }
  if (/(?:^|[\/._=-])(?:auth|oauth2?|sign-?in|log-?in|callback|verify|reset|password|token|payment|checkout|invite|session|secret|api[_-]?key)(?:[\/._=-]|$)/iu.test(path) ||
    /[?&#@;\u0000-\u001f]|%[a-f\d]{2}|[\w-]{48,}/iu.test(path)) return;
  for (const key of url.searchParams.keys()) {
    if (/(?:token|password|secret|credential|signature|session|authorization|api[_-]?key|^code$)/iu.test(key)) return;
  }
  if (/(?:token|password|secret|credential|signature|session|authorization|api[_-]?key|code)=/iu.test(url.hash)) return;
  const address = websiteDisplayUrl(url.href);
  if (!address || address.length > 1024) return;
  return {
    url: address,
    ...(typeof page.group==='string' && page.group.trim() && page.group.length<=64 && !/[\x00-\x1f\x7f]/u.test(page.group) ? {group:page.group}:{}),
    pinned: page.pinned === true,
    muted: page.muted === true,
    zoom: typeof page.zoom === 'number' && Number.isInteger(page.zoom) && page.zoom >= 50 && page.zoom <= 250 ? page.zoom : 100,
  };
}

function snapshot(owner: Source, kind: Kind, name?: string): RecoveryEntry | undefined {
  if (owner.privateMode || !owner.recoveryEnabled) return;
  const tabs: Page[] = [];
  let active = 0;
  for (const tab of owner.tabs) {
    if (tab.isolated || tab.extensionId) continue;
    const page = safePage(tab);
    if (!page) continue;
    if (tab.id === owner.activeId) active = tabs.length;
    tabs.push(page);
  }
  if (tabs.length) return {
    id: randomUUID(), kind, workspaceId: owner.workspaceId, savedAt: Date.now(), name, tabs, active,
  };
}

function readEntries(value: unknown): RecoveryEntry[] {
  if (!Array.isArray(value)) return [];
  const result: RecoveryEntry[] = [];
  for (const row of value.slice(0, 64)) {
    if (!row || typeof row.id !== 'string' || !/^[a-f\d-]{36}$/iu.test(row.id) ||
      typeof row.kind !== 'string' || !Object.hasOwn(limits, row.kind) ||
      typeof row.workspaceId !== 'string' || !/^[a-z\d-]{1,40}$/u.test(row.workspaceId) ||
      !Number.isSafeInteger(row.savedAt) || row.savedAt < 0 || row.savedAt > 8640000000000000 ||
      !Array.isArray(row.tabs) || !row.tabs.length || row.tabs.length > maxTabs ||
      !Number.isInteger(row.active) || row.active < 0 || row.active >= row.tabs.length) continue;
    const tabs: Page[] = [];
    for (const raw of row.tabs) {
      const page = raw && safePage(raw);
      if (!page || page.url !== raw.url) break;
      tabs.push(page);
    }
    if (tabs.length !== row.tabs.length) continue;
    let name: string | undefined;
    if (row.kind === 'saved') {
      try { name = labelValue(row.name); } catch { continue; }
    }
    result.push({ id: row.id, kind: row.kind, savedAt: row.savedAt, workspaceId: row.workspaceId, tabs, active: row.active, name });
  }
  return result;
}

function bounded(entries: RecoveryEntry[]) {
  const counts = { saved: 0, session: 0, workspace: 0, window: 0, interrupted: 0 };
  const budget = { saved: 192 * 1024, automatic: 256 * 1024 };
  return entries.filter(entry => {
    if (counts[entry.kind] >= limits[entry.kind]) return false;
    const bucket = entry.kind === 'saved' ? 'saved' : 'automatic';
    const size = bytes(entry);
    if (size > budget[bucket]) return false;
    counts[entry.kind]++;
    budget[bucket] -= size;
    return true;
  });
}

export class SessionRecovery {
  private readonly profiles = new Map<string, Profile>();

  constructor(private readonly db: Pick<PlatformState, 'get' | 'set'>) {}

  private profile(id: string): Profile {
    const loaded = this.profiles.get(id);
    if (loaded) return loaded;
    const raw = this.db.get(recordKey(id)) as { entries?: unknown; open?: unknown } | undefined;
    // A clean close removes the window's checkpoint. Any remaining checkpoints are interrupted sessions.
    const interrupted = readEntries(raw?.open).filter(entry => entry.kind === 'interrupted');
    const profile: Profile = {
      entries: bounded([...interrupted, ...readEntries(raw?.entries)]),
      live: new Map(),
      interrupted: new Set(interrupted.map(entry => entry.workspaceId)),
    };
    if (interrupted.length) this.write(id, profile);
    this.profiles.set(id, profile);
    return profile;
  }

  private write(id: string, profile: Profile) {
    const open = bounded([...profile.live.values()].reverse());
    this.db.set(recordKey(id), { entries: profile.entries, open });
  }

  pending(id: string) {
    return this.profile(id).entries.some(entry => entry.kind === 'interrupted');
  }

  interrupted(id: string, workspaceId: string) {
    // A previously offered recovery should not hide a newer, cleanly closed session.
    return this.profile(id).interrupted.has(workspaceId);
  }

  checkpoint(owner: Source) {
    if (owner.privateMode || !owner.recoveryEnabled) return;
    const profile = this.profile(owner.profileId);
    const previous = profile.live.get(owner.windowId);
    const entry = snapshot(owner, 'interrupted');
    if (entry?.workspaceId === previous?.workspaceId && entry?.active === previous?.active &&
      JSON.stringify(entry?.tabs) === JSON.stringify(previous?.tabs)) return;
    profile.live.delete(owner.windowId);
    if (entry) profile.live.set(owner.windowId, entry);
    this.write(owner.profileId, profile);
  }

  record(owner: Source, kind: Exclude<Kind, 'interrupted'>, label?: unknown) {
    if (owner.privateMode || !owner.recoveryEnabled) return;
    const profile = this.profile(owner.profileId);
    const entry = snapshot(owner, kind, kind === 'saved' ? labelValue(label) : undefined);
    if (kind === 'saved') {
      if (!entry) throw new Error('Open a regular web page to save a session.');
      const saved = [entry, ...profile.entries.filter(row => row.kind === 'saved')];
      if (bounded(saved).length !== saved.length) throw new Error(full);
    } else {
      profile.live.delete(owner.windowId);
      profile.interrupted.delete(owner.workspaceId);
    }
    if (entry) profile.entries = bounded([entry, ...profile.entries]);
    this.write(owner.profileId, profile);
  }

  importSaved(id:string,rows:RecoveryEntry[],apply:boolean) {
    const profile=this.profile(id);
    const incoming=readEntries(rows);
    if(incoming.length!==rows.length || incoming.some(entry=>entry.kind!=='saved')) throw Error('invalid');
    const merged=new Map(profile.entries.filter(e=>e.kind==='saved').map(e=>[e.id,e]));
    for(const record of incoming) merged.set(record.id,record);
    const next=bounded([...merged.values(),...profile.entries.filter(e=>e.kind!=='saved')]);
    if(next.filter(e=>e.kind==='saved').length!==merged.size)throw Error('quota');
    if(apply){this.write(id,{...profile,entries:next});profile.entries=next;}
  }

  list(id: string) {
    return this.profile(id).entries;
  }

  private get(id: string, key: unknown) {
    const entry = this.list(id).find(row => row.id === key);
    if (!entry) throw new Error(unavailable);
    return entry;
  }

  select(id: string, key: unknown, selection: unknown) {
    const entry = this.get(id, key);
    if (!Array.isArray(selection) || !selection.length || selection.length > entry.tabs.length ||
      selection.some(i => !Number.isInteger(i) || i < 0 || i >= entry.tabs.length) ||
      new Set(selection).size !== selection.length) throw new Error('Select valid tabs to restore.');
    const indices = [...selection].sort((a, b) => a - b);
    const tabs = indices.map(i => {
      const page = entry.tabs[i];
      return { ...blankTab(), ...page, title: new URL(page.url).hostname };
    });
    return { tabs, active: Math.max(0, indices.indexOf(entry.active)), interrupted: entry.kind === 'interrupted' };
  }

  update(id: string, key: unknown, action: 'remove' | 'dismiss') {
    const profile = this.profile(id);
    const entry = this.get(id, key);
    if (action === 'remove') profile.entries = profile.entries.filter(row => row !== entry);
    else if (entry.kind === 'interrupted') entry.kind = 'session';
    this.write(id, profile);
  }
}
