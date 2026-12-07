import type { Session } from 'electron';
import type { MemorySummary } from '../shared/contracts';
import { isUpperMode, memoryProfiles, type MemoryMode, type MemoryPressure } from '../shared/memory-profiles';
import { readFavicon } from './favicon';

const iconEntries = 192;
const hintWindowMs = 60_000;
const maxHintAgeMs = 2_000;

interface Icon {
  profile: string;
  data: string;
  cost: number;
}

interface ConnectionHint {
  owner: object;
  key: string;
  origin: string;
  profile: string;
  session: Session;
  stillCurrent: () => boolean;
}

export class PressureHysteresis {
  state: MemoryPressure = 'unknown';
  private low = 0;
  private high = 0;

  sample(reading: number): boolean {
    const previous = this.state;
    this.low = reading === 1 ? this.low + 1 : 0;
    this.high = reading === 2 ? this.high + 1 : 0;
    if (reading < 0) this.state = 'unknown';
    else if (this.low >= 3) this.state = 'low';
    else if (this.high >= 5) this.state = 'normal';
    return this.state !== previous;
  }

  reset(): void {
    this.state = 'unknown';
    this.low = 0;
    this.high = 0;
  }
}

export class MemoryGovernor {
  private readonly icons = new Map<string, Icon>();
  private readonly iconJobs = new Map<AbortController, string>();
  private readonly hints: { key: string; time: number }[] = [];
  private iconBytes = 0;
  private pending: ConnectionHint | undefined;
  private timer: NodeJS.Timeout | undefined;
  private checkingNetwork = false;
  private closed = false;
  private suspended = false;
  private battery = false;
  private mediaActive = false;
  private readonly pressure = new PressureHysteresis();

  constructor(private mode: MemoryMode, private readonly unrestricted?: () => Promise<boolean>) {}

  get summary(): MemorySummary {
    return {
      pressure: this.pressure.state, faviconBytes: this.iconBytes, faviconEntries: this.icons.size,
      pendingIcons: this.iconJobs.size, speculationAvailable: this.canHint(),
    };
  }

  setMode(mode: MemoryMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.cancelHint();
    this.trim(this.pressure.state === 'low' ? memoryProfiles['epic-light'].faviconBytes : memoryProfiles[mode].faviconBytes);
    const surplus = this.iconJobs.size - memoryProfiles[mode].faviconRequests;
    if (surplus > 0) for (const controller of [...this.iconJobs.keys()].slice(-surplus)) controller.abort();
    if (this.mediaPriority) for (const controller of this.iconJobs.keys()) controller.abort();
  }

  get mediaPriority(): boolean { return this.mediaActive && isUpperMode(this.mode); }

  setMediaActive(active: boolean): void {
    this.mediaActive = active;
    if (!this.mediaPriority) return;
    this.cancelHint();
    for (const controller of this.iconJobs.keys()) controller.abort();
  }

  samplePressure(reading: number): boolean {
    const changed = this.pressure.sample(reading);
    if (!changed) return false;
    if (this.pressure.state !== 'normal') this.cancelHint();
    if (this.pressure.state === 'low') {
      this.trim(memoryProfiles['epic-light'].faviconBytes);
      for (const controller of this.iconJobs.keys()) controller.abort();
    }
    return true;
  }

  setBattery(battery: boolean): void {
    this.battery = battery;
    if (battery) this.cancelHint();
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    this.pressure.reset();
    this.cancelHint();
    if (suspended) for (const controller of this.iconJobs.keys()) controller.abort();
  }

  icon(key: string): string | null {
    return this.icons.get(key)?.data ?? null;
  }

  async loadIcon(profile: string, url: string, session: Session, signal: AbortSignal): Promise<string | null> {
    if (this.closed || this.suspended || signal.aborted) return null;
    const key = JSON.stringify([profile, url]);
    const cached = this.icons.get(key);
    if (cached) {
      this.icons.delete(key);
      this.icons.set(key, cached);
      return key;
    }
    if (this.mediaPriority || this.pressure.state === 'low' || this.iconJobs.size >= memoryProfiles[this.mode].faviconRequests) return null;
    const controller = new AbortController();
    this.iconJobs.set(controller, profile);
    const combined = AbortSignal.any([signal, controller.signal]);
    try {
      const data = await readFavicon(session, url, combined);
      if (!data || combined.aborted) return null;
      const cost = 2 * (key.length + data.length);
      const limit = memoryProfiles[this.mode].faviconBytes;
      if (cost > limit) return null;
      this.removeIcon(key);
      this.icons.set(key, { profile, data, cost });
      this.iconBytes += cost;
      this.trim(limit);
      return key;
    } finally {
      this.iconJobs.delete(controller);
    }
  }

  forgetProfile(profile: string): void {
    if (this.pending?.profile === profile) this.cancelHint();
    for (const [key, icon] of this.icons) if (icon.profile === profile) this.removeIcon(key);
    for (const [controller, owner] of this.iconJobs) if (owner === profile) controller.abort();
  }

  private removeIcon(key: string): void {
    const icon = this.icons.get(key);
    if (icon && this.icons.delete(key)) this.iconBytes -= icon.cost;
  }

  private trim(limit: number): void {
    for (const key of this.icons.keys()) {
      if (this.iconBytes <= limit && this.icons.size <= iconEntries) break;
      this.removeIcon(key);
    }
  }

  canHint(): boolean {
    return Boolean(this.unrestricted && !this.closed && !this.battery && !this.suspended && !this.mediaPriority &&
      this.pressure.state === 'normal' && memoryProfiles[this.mode].hints);
  }

  offerHint(hint: ConnectionHint): void {
    if (!this.canHint() || this.checkingNetwork || !hint.stillCurrent()) return;
    this.cancelHint();
    this.pending = hint;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.dispatchHint(hint, performance.now());
    }, memoryProfiles[this.mode].hintDelayMs);
    this.timer.unref();
  }

  cancelHint(owner?: object, key?: string): void {
    if (!this.pending || (owner && this.pending.owner !== owner) || (key && this.pending.key !== key)) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }

  private async dispatchHint(hint: ConnectionHint, started: number): Promise<void> {
    while (this.hints[0] && started - this.hints[0].time >= hintWindowMs) this.hints.shift();
    const key = JSON.stringify([hint.profile, hint.origin]);
    const current = () => this.pending === hint && this.canHint() && hint.stillCurrent() &&
      performance.now() - started <= maxHintAgeMs;
    if (!current() || this.hints.length >= memoryProfiles[this.mode].hints || this.hints.some((entry) => entry.key === key)) {
      if (this.pending === hint) this.cancelHint();
      return;
    }
    this.checkingNetwork = true;
    try {
      if (!await this.unrestricted?.() || !current()) return;
      if (await hint.session.resolveProxy(hint.origin) !== 'DIRECT' || !current()) return;
      hint.session.preconnect({ url: hint.origin, numSockets: 1 });
      this.hints.push({ key, time: performance.now() });
    } catch {
      // A failed hint never affects navigation.
    } finally {
      if (this.pending === hint) this.cancelHint();
      this.checkingNetwork = false;
    }
  }

  close(): void {
    this.closed = true;
    this.cancelHint();
    this.trim(0);
    this.hints.length = 0;
    for (const controller of this.iconJobs.keys()) controller.abort();
  }
}
