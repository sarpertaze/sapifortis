import { app } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { customDns, listed, parseDomains, type Rules } from './security-policy';
import type { PlatformState } from './state-db';

type Day = { date: string; blocked: number; cleaned: number };
export type ProfileSafety = { rules: Record<string, Rules>; collect: boolean; days: Day[] };
export const dnsOptions = {
  automatic: '',
  system: '',
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  quad9: 'https://dns.quad9.net/dns-query',
  google: 'https://dns.google/dns-query',
};

function day(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
export function totals(days: Day[], count: number) {
  const start = day(count - 1);
  return days.reduce(
    (sum, item) =>
      item.date < start
        ? sum
        : {
            blocked: sum.blocked + item.blocked,
            cleaned: sum.cleaned + item.cleaned,
          },
    { blocked: 0, cleaned: 0 },
  );
}

export class Protection {
  private profiles = new Map<string, ProfileSafety>();
  private dirty = new Set<string>();
  private timer?: NodeJS.Timeout;
  private hosts = new Set<string>();
  private readonly file: string;
  private running?: Promise<void>;
  readonly ready: Promise<void>;
  enabled = true;
  updated = 0;
  dns = 'automatic';
  constructor(
    private db: PlatformState,
    root: string,
  ) {
    this.enabled = db.get('threat-filter') !== false;
    const dns = db.get('secure-dns');
    if (typeof dns === 'string' && (Object.hasOwn(dnsOptions, dns) || customDns(dns))) this.configure(dns);
    this.file = join(root, 'Privacy', 'threats.json');
    this.ready = readFile(this.file, 'utf8')
      .then((raw) => {
        const { sha, data, time } = JSON.parse(raw);
        const hosts = this.validate(sha, data);
        if (Number.isFinite(time)) {
          this.hosts = hosts;
          this.updated = time;
        }
      })
      .catch(() => undefined);
  }
  configure(name: string) {
    const provider = Object.hasOwn(dnsOptions, name) ? dnsOptions[name as keyof typeof dnsOptions] : customDns(name);
    if (provider === undefined) throw Error('Invalid DNS provider');
    app.configureHostResolver(
      provider
        ? { secureDnsMode: 'secure', secureDnsServers: [provider], enableBuiltInResolver: true }
        : name === 'system'
          ? { secureDnsMode: 'off', enableBuiltInResolver: false }
          : { secureDnsMode: 'automatic' },
    );
    this.dns = name;
  }
  profile(id: string, ephemeral: boolean) {
    let profile = this.profiles.get(id);
    if (!profile) {
      const stored = !ephemeral && (this.db.get('protection-v1:' + id) as ProfileSafety | undefined);
      profile = stored || { rules: {}, collect: !ephemeral, days: [] };
      const cutoff = day(29);
      const prior = profile.days.length;
      profile.days = profile.days.filter((item) => item.date >= cutoff);
      if (!ephemeral && profile.days.length !== prior) this.db.set('protection-v1:' + id, profile);
      this.profiles.set(id, profile);
    }
    return profile;
  }
  forget(id: string) {
    this.profiles.delete(id);
  }
  save(id: string) {
    this.db.set('protection-v1:' + id, this.profiles.get(id));
    this.dirty.delete(id);
  }
  record(id: string, field: 'blocked' | 'cleaned') {
    const profile = this.profile(id, false);
    if (!profile.collect) return;
    const date = day(0);
    let entry = profile.days.find((row) => row.date === date);
    if (!entry) {
      entry = { date, blocked: 0, cleaned: 0 };
      const start = day(29);
      profile.days = [...profile.days.filter((row) => row.date >= start), entry];
    }
    entry[field]++;
    this.dirty.add(id);
    this.timer ??= setTimeout(() => this.flush(), 15000);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const id of this.dirty) {
      try {
        this.save(id);
      } catch {
        /* Keep counters in memory if storage is unavailable. */
      }
    }
  }
  matches(host: string) {
    return this.enabled && listed(this.hosts, host);
  }
  get size() {
    return this.hosts.size;
  }
  private validate(sha: string, data: string) {
    if (
      typeof data !== 'string' ||
      data.length > 12000000 ||
      createHash('sha1')
        .update('blob ' + Buffer.byteLength(data) + '\0')
        .update(data)
        .digest('hex') !== sha
    )
      throw Error('Threat list integrity check failed');
    const hosts = parseDomains(data);
    if (hosts.size < 10000 || hosts.size > 400000) throw Error('Incomplete threat list');
    return hosts;
  }
  refresh() {
    return (this.running ??= this.fetchList().finally(() => {
      this.running = undefined;
    }));
  }
  private async fetchList() {
    await this.ready;
    const file = 'wildcard/tif.mini-onlydomains.txt';
    const get = async (url: string, limit: number) => {
      const result = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
      if (!result.ok || !result.body) throw Error('Threat list unavailable');
      const parts: Uint8Array[] = [];
      const reader = result.body.getReader();
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        limit -= chunk.length;
        if (limit < 0) throw Error('Threat list size exceeds limit');
        parts.push(chunk);
      }
      return Buffer.concat(parts).toString('utf8');
    };
    // Git blob identity checks consistency across the metadata and raw download. TLS authenticates the publisher.
    const { sha } = JSON.parse(
      await get('https://api.github.com/repos/hagezi/dns-blocklists/contents/' + file, 100000),
    );
    const data = await get('https://raw.githubusercontent.com/hagezi/dns-blocklists/main/' + file, 12000000);
    const hosts = this.validate(sha, data);
    const time = Date.now();
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = this.file + randomUUID();
    try {
      await writeFile(tmp, JSON.stringify({ sha, data, time }), { flag: 'wx' });
      await rename(tmp, this.file);
    } finally {
      await rm(tmp, { force: true });
    }
    this.hosts = hosts;
    this.updated = time;
  }
}
