import { createHash } from 'node:crypto';
import { localHtml } from './local-html';
import { httpUrl } from './policy';
import type { PlatformState } from './state-db';

type Profile = { profileId: string; privateMode: boolean; guestMode?: boolean };
type Page = { url: string; isolated?: string; extensionId?: string };

export function zoomKey(profile: Profile, page: Page): string | undefined {
  if (profile.privateMode || profile.guestMode || page.extensionId) return;
  const file = localHtml(page.url);
  // Local HTML runs in an isolated view. Store no path, query or fragment in the settings.
  const site = file
    ? 'file:' + file.pathname.toLowerCase()
    : !page.isolated
      ? httpUrl(page.url)?.origin
      : undefined;
  if (!site) return;
  return createHash('sha256')
    .update(JSON.stringify([profile.profileId, site]))
    .digest('hex');
}

// Only manual changes create entries. Keep 100% resets so older saved tabs cannot revive an old setting.
export class PageZoom {
  private readonly levels = new Map<string, number>();
  constructor(private readonly db: PlatformState) {
    const entries = db.get('page-zoom');
    if (Array.isArray(entries)) {
      for (const row of entries.slice(-2048)) {
        if (
          Array.isArray(row) &&
          typeof row[0] === 'string' &&
          /^[a-f0-9]{64}$/.test(row[0]) &&
          Number.isInteger(row[1]) &&
          row[1] >= 50 &&
          row[1] <= 250
        )
          this.levels.set(row[0], row[1]);
      }
    }
  }

  read(key: string | undefined, fallback: number) {
    return key ? (this.levels.get(key) ?? fallback) : fallback;
  }

  save(key: string, percent: number) {
    if (this.levels.get(key) === percent) return;
    const next = new Map(this.levels);
    next.delete(key);
    next.set(key, percent);
    const entries = [...next].slice(-2048);
    this.db.set('page-zoom', entries);
    this.levels.clear();
    for (const [id, value] of entries) this.levels.set(id, value);
  }
}
