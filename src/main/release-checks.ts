import { gt, parse, type SemVer } from 'semver';
import type { UpdateStatus } from '../shared/contracts';
import { isObject } from './policy';

const repository = 'sarpertaze/sapifortis-releases';
const releasePage = `https://github.com/${repository}/releases`;
const releaseFeed = `https://api.github.com/repos/${repository}/releases?per_page=30`;
const startupDelay = 15_000;
const checkInterval = 6 * 60 * 60 * 1000;

function findUpdate(releases: unknown, installed: string): UpdateStatus {
  const current = parse(installed);
  if (!current || !Array.isArray(releases)) return { status: 'unavailable' };

  let newest: { version: SemVer; tag: string } | undefined;
  for (const release of releases) {
    if (!isObject(release) || release.draft !== false || typeof release.tag_name !== 'string' ||
        !Array.isArray(release.assets)) continue;
    const tag = release.tag_name;
    const version = parse(tag);
    if (!version || (tag !== version.version && tag !== `v${version.version}`) ||
        release.prerelease !== Boolean(version.prerelease.length) || !gt(version, newest?.version ?? current)) continue;
    if (version.prerelease.length && version.prerelease[0] !== current.prerelease[0]) continue;

    const installerName = `Sapifortis-Setup-${version.version}-x64.exe`;
    const installerUrl = `${releasePage}/download/${tag}/${installerName}`;
    if (release.assets.some((asset: unknown) => isObject(asset) && asset.name === installerName && asset.state === 'uploaded' &&
        typeof asset.size === 'number' && asset.size > 0 && asset.browser_download_url === installerUrl)) {
      newest = { version, tag };
    }
  }
  return newest ? { status: 'available', version: newest.version.version, tag: newest.tag } : { status: 'current' };
}

export class ReleaseChecks {
  status: UpdateStatus = { status: 'idle' };
  private timer: NodeJS.Timeout | undefined;
  private request: AbortController | undefined;
  private closed = false;

  constructor(private readonly installed: string, private readonly notify: () => void,
    private readonly fetchRelease: (url: string, options: RequestInit) => Promise<Response>) {}

  start(): void {
    if (!this.timer && !this.closed) this.schedule(startupDelay);
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => {
      void this.check();
      this.schedule(checkInterval);
    }, delay).unref();
  }

  async check(): Promise<void> {
    if (this.closed || this.request) return;
    this.request = new AbortController();
    this.status = { status: 'checking' };
    this.notify();
    try {
      const response = await this.fetchRelease(releaseFeed, {
        credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.any([this.request.signal, AbortSignal.timeout(10_000)]),
      });
      this.status = response.ok ? findUpdate(await response.json(), this.installed) : { status: 'unavailable' };
    } catch {
      this.status = { status: 'unavailable' };
    } finally {
      this.request = undefined;
      if (!this.closed) this.notify();
    }
  }

  get url(): string | undefined {
    if (this.status.status === 'available') return `${releasePage}/tag/${encodeURIComponent(this.status.tag)}`;
    return undefined;
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.request?.abort();
  }
}
