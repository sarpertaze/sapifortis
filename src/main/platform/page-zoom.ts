import type { SyncRow } from '../../shared/cloud-sync';
import { createHash } from 'node:crypto';
import { localHtml } from './local-html';
import { httpUrl } from './policy';
import type { PlatformState } from './state-db';

type Profile = { profileId: string; privateMode: boolean; guestMode?: boolean };
type Page = { url: string; isolated?: string; extensionId?: string };

export function zoomKey(profile: Profile, page: Page) {
  if (profile.privateMode || profile.guestMode || page.extensionId) return;
  const file = localHtml(page.url);
  // Local HTML runs in an isolated view. Store no path, query or fragment in the settings.
  const site = file
    ? 'file:' + file.pathname.toLowerCase()
    : !page.isolated
      ? httpUrl(page.url)?.origin
      : undefined;
  if (!site) return;
  const legacy = createHash('sha256').update(JSON.stringify([profile.profileId, site])).digest('hex');
  const id = createHash('sha256').update(site).digest('hex');
  return { profile: profile.profileId, id, legacy };
}

type Key = ReturnType<typeof zoomKey>;
export const defaultZoomId=createHash('sha256').update('sapifortis:default-zoom').digest('hex');
const valid = (id: unknown, level: unknown) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) &&
  typeof level === 'number' && Number.isInteger(level) && level >= 50 && level <= 250;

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

  private readonly profiles = new Map<string,Map<string,number>>();

  private forProfile(profile: string) {
    const existing = this.profiles.get(profile);
    if (existing) return existing;
    const levels = new Map<string,number>();
    const stored = this.db.get('page-zoom.v2:' + profile);
    if (Array.isArray(stored)) for (const row of stored.slice(-2048)) {
      if (Array.isArray(row) && valid(row[0], row[1])) levels.set(row[0], row[1]);
    }
    this.profiles.set(profile, levels);
    return levels;
  }

  read(key: Key, fallback: number) {
    if (!key) return fallback;
    // Old keys included the profile ID. Migrate only when a matching document is visited.
    const previous = this.levels.get(key.legacy);
    const level = this.forProfile(key.profile).get(key.id);
    if (previous !== undefined) this.save(key, level ?? previous);
    return level ?? previous ?? this.forProfile(key.profile).get(defaultZoomId) ?? fallback;
  }

  save(key: NonNullable<Key>, percent: number) {
    const levels = this.forProfile(key.profile);
    if (levels.get(key.id) === percent && !this.levels.has(key.legacy)) return;
    const next = new Map(levels);
    next.delete(key.id);
    next.set(key.id, percent);
    const entries = [...next].slice(-2048);
    const changes: [string,unknown][] = [['page-zoom.v2:' + key.profile, entries]];
    if (this.levels.has(key.legacy))
      changes.push(['page-zoom', [...this.levels].filter(([id]) => id !== key.legacy)]);
    this.db.write(changes);
    this.levels.delete(key.legacy);
    this.profiles.set(key.profile, new Map(entries));
  }

  rows(profile:string):SyncRow[] {
    return [...this.forProfile(profile)].map(([id,level]) => ({id,value:{level}}));
  }

  replace(profile:string, expected:SyncRow[], rows:SyncRow[]) {
    if (JSON.stringify(this.rows(profile)) !== JSON.stringify(expected)) throw Error('changed');
    if (rows.length>2048) throw Error('quota');
    const next = new Map<string,number>();
    for (const {id,value} of rows) {
      if (next.has(id) || !valid(id,value.level) || Object.keys(value).length!==1) throw Error('invalid');
      next.set(id,value.level as number);
    }
    this.db.set('page-zoom.v2:' + profile,[...next]);
    this.profiles.set(profile,next);
  }
}
