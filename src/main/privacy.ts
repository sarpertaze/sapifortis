import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Session } from 'electron';
import type { PrivacySummary } from '../shared/contracts';

const bundledHash = 'c8e9b0d8017d7068ce559b52a25320ec3c2144ed9801335c6e908bf99a9553f5';
const maxListBytes = 1024 * 1024;
const maxUrlBytes = 32 * 1024;
const maxPending = 512;
const matchDeadlineMs = 150;
const maxProfiles = 64;
const maxSitesPerProfile = 512;
const unavailableMessage = 'Network filtering is unavailable. Pages can still load.';

interface NativeFilter {
  shouldBlock(url: string, source: string, requestType: string, method: string): Promise<boolean>;
}

interface NativeAddon {
  compileFilters(rules: string): Promise<NativeFilter>;
}

interface PrivacyOptions {
  addonPath: string;
  filtersPath: string;
  filtersSha256?: string;
  isEnabled: () => boolean;
  exceptions: (profile: string) => readonly string[];
  onBlocked: (profile: string) => void;
}

interface ProfileCounters {
  total: number;
  sites: Map<string, number>;
}

const requestTypes: Readonly<Record<string, string>> = {
  subFrame: 'subdocument',
  stylesheet: 'stylesheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'object',
  xhr: 'xmlhttprequest',
  ping: 'ping',
  cspReport: 'csp',
  media: 'media',
  webSocket: 'websocket',
};

function webUrl(value: string | undefined, includeWebSocket = false): URL | null {
  if (!value || value.length > maxUrlBytes) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed;
    if (includeWebSocket && (parsed.protocol === 'ws:' || parsed.protocol === 'wss:')) return parsed;
  } catch {
    return null;
  }
  return null;
}

export function privacyHostname(url: string | undefined): string | null {
  return webUrl(url)?.hostname.replace(/\.$/, '') || null;
}

async function loadRules(path: string, expectedHash: string): Promise<string> {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 1 || info.size > maxListBytes) throw new Error('Invalid filter list size');
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw new Error('Filter list changed during read');
    const rules = new TextDecoder('utf-8', { fatal: true })
      .decode(buffer.subarray(0, bytesRead))
      .replaceAll('\r\n', '\n');
    const digest = createHash('sha256').update(rules).digest('hex');
    if (digest !== expectedHash) throw new Error('Filter list failed its integrity check');
    return rules;
  } finally {
    await file.close();
  }
}

export class PrivacyShield {
  readonly ready: Promise<void>;
  private readonly attached = new WeakMap<Session, { active: boolean }>();
  private readonly counters = new Map<string, ProfileCounters>();
  private engine: NativeFilter | null = null;
  private pending = 0;
  private message: string | null = 'Preparing network filtering.';

  constructor(private readonly options: PrivacyOptions) {
    this.ready = this.start();
  }

  private async start(): Promise<void> {
    try {
      const rules = await loadRules(this.options.filtersPath, this.options.filtersSha256 ?? bundledHash);
      const requireAddon = createRequire(this.options.addonPath);
      const addon = requireAddon(this.options.addonPath) as NativeAddon;
      this.engine = await addon.compileFilters(rules);
      this.message = null;
    } catch {
      this.message = unavailableMessage;
    }
  }

  attach(browserSession: Session, profile: string, topUrl: (webContentsId: number) => string | undefined,
    mainFrame?: (id: number, url: string, method: string) => Electron.CallbackResponse): void {
    if (this.attached.has(browserSession)) return;
    const lease = { active: true };
    this.attached.set(browserSession, lease);
    // Electron supports one onBeforeRequest listener per session.
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      if (details.resourceType === 'mainFrame') {
        callback(details.webContentsId === undefined ? {} : mainFrame?.(details.webContentsId, details.url, details.method) ?? {});
        return;
      }
      const engine = this.engine;
      if (!engine || !this.options.isEnabled()) {
        callback({});
        return;
      }
      const destination = webUrl(details.url, true);
      if (!destination || Buffer.byteLength(destination.href) > maxUrlBytes || details.method.length > 32) {
        callback({});
        return;
      }
      let source = webUrl(details.initiatorOrigin);
      let top = details.webContentsId === undefined ? null : webUrl(topUrl(details.webContentsId));
      try {
        const frame = details.frame;
        source ??= webUrl(frame?.url);
        top = webUrl(frame?.top?.url) ?? top;
      } catch {
        // A frame can disappear while Chromium is delivering a request.
      }
      top ??= source;
      const hostname = privacyHostname(top?.href);
      if (!top || Buffer.byteLength((source ?? top).origin) > maxUrlBytes
        || (hostname && this.options.exceptions(profile).includes(hostname))) {
        callback({});
        return;
      }
      if (this.pending >= maxPending) {
        this.message = 'Some requests skipped network filtering because it was busy.';
        callback({});
        return;
      }

      this.pending += 1;
      let replied = false;
      const deadline = setTimeout(() => {
        this.message ??= 'Some requests skipped network filtering because it was busy.';
        finish(false);
      }, matchDeadlineMs);
      const finish = (blocked: boolean) => {
        if (replied) return;
        replied = true;
        clearTimeout(deadline);
        const cancel = blocked && lease.active && this.options.isEnabled()
          && !(hostname && this.options.exceptions(profile).includes(hostname));
        if (!cancel) {
          callback({});
          return;
        }
        callback({ cancel: true });
        this.count(profile, hostname);
        this.options.onBlocked(profile);
      };
      const handleNativeFailure = () => {
        this.engine = null;
        this.message = unavailableMessage;
        finish(false);
      };
      try {
        const match = engine.shouldBlock(
          destination.href,
          (source ?? top).origin,
          requestTypes[details.resourceType] ?? 'other',
          details.method,
        );
        void match.then(finish, handleNativeFailure)
          .catch(() => finish(false))
          .finally(() => { this.pending -= 1; });
      } catch {
        this.pending -= 1;
        handleNativeFailure();
      }
    });
  }

  detach(browserSession: Session): void {
    const lease = this.attached.get(browserSession);
    if (!lease) return;
    lease.active = false;
    this.attached.delete(browserSession);
    browserSession.webRequest.onBeforeRequest(null);
  }

  forgetProfile(profile: string): void {
    this.counters.delete(profile);
  }

  private count(profile: string, hostname: string | null): void {
    let stats = this.counters.get(profile);
    if (!stats) {
      if (this.counters.size >= maxProfiles) {
        const oldest = this.counters.keys().next();
        if (!oldest.done) this.counters.delete(oldest.value);
      }
      stats = { total: 0, sites: new Map() };
      this.counters.set(profile, stats);
    }
    stats.total += 1;
    if (!hostname) return;
    if (!stats.sites.has(hostname) && stats.sites.size >= maxSitesPerProfile) {
      const oldest = stats.sites.keys().next();
      if (!oldest.done) stats.sites.delete(oldest.value);
    }
    stats.sites.set(hostname, (stats.sites.get(hostname) ?? 0) + 1);
  }

  status(profile: string, url: string): PrivacySummary {
    const hostname = privacyHostname(url);
    const stats = this.counters.get(profile);
    const exceptions = [...this.options.exceptions(profile)];
    return {
      enabled: this.options.isEnabled(),
      available: this.engine !== null,
      blocked: stats?.total ?? 0,
      siteBlocked: hostname ? (stats?.sites.get(hostname) ?? 0) : 0,
      exception: hostname !== null && exceptions.includes(hostname),
      exceptions,
      message: this.message,
    };
  }
}
