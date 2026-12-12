import type { WebContents } from 'electron';
import type { PlatformState } from './state-db';
import type { ProtectionReason, TabPerformance, TabUsage } from '../../shared/tab-performance';
import { httpUrl } from './policy';

export const backgroundGraceMs = 120_000;
const samplingDelayMs = 5_000;
const siteLimit = 256;
interface Page {
  id: string;
  title: string;
  url: string;
  view?: { webContents: WebContents };
  pinned: boolean;
  playing?: boolean;
  isolated?: string;
  extensionId?: string;
  error?: string;
  crashed?: boolean;
  access?: { pending: boolean; granted: Set<string> };
}
interface WindowPages {
  profileId: string;
  privateMode: boolean;
  activeId: string;
  splitId?: string;
  fullscreenId?: string;
  closed: boolean;
  switching: boolean;
  tabs: Page[];
  parked: ReadonlyMap<string, {tabs: Page[]}>;
}
interface Tracker {
  idleSince: number;
  asleep: boolean;
  pending?: Promise<void>;
  wake?: boolean;
  unsupported?: boolean;
  before?: { pid: number; size: number; at: number };
  reduction?: { pid: number; amount: number };
}
export interface ProcessMemory {
  sizes: Map<number, number>;
  shared: Set<number>;
}
export function processMemory(metrics: Array<{pid: number; memory: {workingSetSize: number}}>, contents: WebContents[]): ProcessMemory {
  const sizes = new Map<number, number>();
  for (const {pid, memory} of metrics) {
    if (pid > 0 && Number.isFinite(memory.workingSetSize) && memory.workingSetSize > 0) sizes.set(pid, memory.workingSetSize);
  }
  const seen = new Set<number>();
  const shared = new Set<number>();
  for (const page of contents) {
    if (page.isDestroyed()) continue;
    const pid = page.getOSProcessId();
    if (seen.has(pid)) shared.add(pid);
    seen.add(pid);
  }
  return { sizes, shared };
}

function foreground(owner: WindowPages, tab: Page) {
  return !tab.view || owner.activeId === tab.id || owner.splitId === tab.id || owner.fullscreenId === tab.id;
}
function siteOf(tab: Page) {
  return tab.extensionId ? undefined : httpUrl(tab.url)?.hostname;
}

function protection(tab: Page, page: WebContents, kept: boolean): ProtectionReason | undefined {
  if (tab.playing || page.isCurrentlyAudible()) return 'media';
  if (tab.access?.pending || tab.access?.granted.size || page.isBeingCaptured()) return 'capture';
  if (kept) return 'kept';
  if (tab.pinned) return 'pinned';
  if (tab.error || tab.crashed || page.isLoadingMainFrame()) return 'busy';
  if (page.isDevToolsOpened() || page.debugger.isAttached()) return 'tools';
  if (!page.getBackgroundThrottling()) return 'unavailable';
}

// Use a short-lived Chromium lifecycle command. Never take an extension's debugger session.
async function lifecycle(page: WebContents, state: 'frozen' | 'active') {
  if (page.isDestroyed() || page.debugger.isAttached()) return false;
  const client = page.debugger;
  let attached = false;
  const detached = () => { attached = false; };
  try {
    client.attach();
    attached = true;
    client.once('detach', detached);
    await client.sendCommand('Page.setWebLifecycleState', { state });
    return attached && !page.isDestroyed();
  } catch {
    return false;
  } finally {
    client.removeListener('detach', detached);
    if (attached && !page.isDestroyed() && client.isAttached()) client.detach();
  }
}

export class AutomaticTabPerformance {
  private readonly trackers = new WeakMap<WebContents, Tracker>();
  private readonly byProfile = new Map<string, Set<string>>();
  private readonly timer: NodeJS.Timeout;

  constructor(private db: Pick<PlatformState, 'get' | 'set'>,
    private windows: () => Iterable<WindowPages>, private readMemory: () => ProcessMemory) {
    this.timer = setInterval(() => { void this.tick().catch(() => {}); }, samplingDelayMs);
    this.timer.unref();
  }

  dispose() { clearInterval(this.timer); }

  private sites(profile: string) {
    let sites = this.byProfile.get(profile);
    if (!sites) {
      const saved = this.db.get('keep-active:' + profile);
      sites = new Set(Array.isArray(saved) ? saved.filter(s => typeof s === 'string').slice(0, siteLimit) : []);
      this.byProfile.set(profile, sites);
    }
    return sites;
  }

  private kept(owner: WindowPages, tab: Page) {
    const site = siteOf(tab);
    return !!site && !owner.privateMode && !tab.isolated && this.sites(owner.profileId).has(site);
  }

  private wake(page: WebContents, record: Tracker, now: number) {
    record.idleSince = now;
    record.before = record.reduction = undefined;
    if (record.pending) {
      record.wake = true;
      return record.pending;
    }
    if (!record.asleep) return;
    record.pending = lifecycle(page, 'active').then(ok => {
      if (ok) record.asleep = false;
      record.pending = undefined;
      record.wake = false;
    });
    return record.pending;
  }

  // Wake on selection, including split view and workspace changes, without waiting for polling.
  layout(owner: WindowPages) {
    const now = Date.now();
    for (const tab of owner.tabs) {
      const page = tab.view?.webContents;
      if (!page || page.isDestroyed()) continue;
      const record = this.trackers.get(page);
      if (!record) this.trackers.set(page, { idleSince: now, asleep: false });
      else if (foreground(owner, tab)) void this.wake(page, record, now);
    }
  }

  async tick(now = Date.now()) {
    let sample: ProcessMemory | undefined;
    const memory = () => sample ??= this.readMemory();
    const changes: Promise<void>[] = [];
    for (const owner of this.windows()) {
      if (owner.closed || owner.switching) continue;
      const parked = [...owner.parked.values()].flatMap(item => item.tabs);
      for (const tab of [...owner.tabs, ...parked]) {
        const page = tab.view?.webContents;
        if (!page || page.isDestroyed()) continue;
        let record = this.trackers.get(page);
        if (!record) {
          record = { idleSince: now, asleep: false };
          this.trackers.set(page, record);
        }
        if (foreground(owner, tab) || !siteOf(tab) || protection(tab, page, this.kept(owner, tab))) {
          const wake = this.wake(page, record, now);
          if (wake) changes.push(wake);
          continue;
        }
        if (record.pending) continue;
        if (record.asleep) {
          const before = record.before;
          if (before && now - before.at >= samplingDelayMs) {
            const pid = page.getOSProcessId();
            const size = memory().sizes.get(pid);
            if (before.pid === pid && size !== undefined && !memory().shared.has(pid)) {
              record.reduction = { pid, amount: before.size - size };
            }
            record.before = undefined;
          }
          continue;
        }
        if (now - record.idleSince < backgroundGraceMs || record.unsupported) continue;
        const pid = page.getOSProcessId();
        const size = memory().sizes.get(pid);
        if (size !== undefined && !memory().shared.has(pid)) record.before = { pid, size, at: now };
        const entry = record;
        entry.pending = lifecycle(page, 'frozen').then(ok => {
          entry.pending = undefined;
          entry.asleep = ok;
          entry.unsupported = !ok;
          if (entry.wake || owner.closed || foreground(owner, tab)) return this.wake(page, entry, Date.now());
        });
        changes.push(entry.pending);
      }
    }
    await Promise.all(changes);
  }

  async report(owner: WindowPages, args: Record<string, unknown>): Promise<TabPerformance> {
    const isolated = owner.tabs.find(tab => tab.id === owner.activeId)?.isolated;
    const restricted = owner.privateMode || !!isolated;
    const sites = restricted ? new Set<string>() : this.sites(owner.profileId);
    if (args.keep !== undefined) {
      const { site, id, keep } = args;
      const source = owner.tabs.find(tab => tab.id === id && !tab.isolated && siteOf(tab) === site);
      if (restricted || typeof site !== 'string' || typeof keep !== 'boolean' ||
          (keep ? !source : !sites.has(site))) throw new Error('Select an available site in a regular tab.');
      const next = new Set(sites);
      if (keep) next.add(site);
      else next.delete(site);
      if (next.size > siteLimit) throw new Error('Remove a site before adding another one.');
      this.db.set('keep-active:' + owner.profileId, [...next]);
      this.byProfile.set(owner.profileId, next);
      await this.tick();
    }
    const memory = this.readMemory();
    const visible = isolated ? owner.tabs.filter(tab => tab.isolated === isolated) : owner.tabs;
    const tabs = visible.map((tab): TabUsage => {
      const page = tab.view?.webContents;
      const site = siteOf(tab);
      const kept = this.kept(owner, tab);
      const base = { id: tab.id, title: tab.title, site, kept, canKeep: !!site && !owner.privateMode && !tab.isolated };
      if (!page || page.isDestroyed() || !site || tab.crashed) return { ...base, state: 'unloaded' };
      const record = this.trackers.get(page);
      const reason = foreground(owner, tab) ? (kept ? 'kept' : undefined)
        : protection(tab, page, kept) ?? (record?.unsupported ? 'unavailable' : undefined);
      const pid = page.getOSProcessId();
      const state = foreground(owner, tab) ? 'active' : record?.asleep ? 'sleeping' : reason ? 'protected' : 'background';
      return { ...base, state, reason, workingSetKiB: memory.sizes.get(pid), shared: memory.shared.has(pid),
        reductionKiB: state === 'sleeping' && !memory.shared.has(pid) && record?.reduction?.pid === pid
          ? record.reduction.amount : undefined };
    });
    return { tabs, keptSites: restricted ? [] : [...this.sites(owner.profileId)].sort() };
  }
}
