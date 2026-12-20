import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { httpUrl } from './transport.js';
import { sessionNavigationUrl, websiteDisplayUrl } from '../platform/policy';
import { bookmarkAddress } from '../../shared/bookmark-url';
import { hash, journal, type LocalView } from './sync-local';

const MAX_BACKUP_BYTES = 12 * 1024 * 1024;
export const MAX_VISITS = 5000;
const MAX_BOOKMARKS = 5000;
const MAX_FOLDERS = 1000;
const ID = /^[a-f\d-]{36}$/u;
const SCHEMA = 1;
export type Visit = { url: string; title: string; visitedAt: number };
export type Bookmark = { id: string; url: string; title: string; folder: string; createdAt: number; parent?: string };
export type BookmarkFolder = { id: string; title: string; parent?: string; createdAt: number };
type Sections = { history: Visit[]; bookmarks: Bookmark[]; folders: BookmarkFolder[] };
export type Backup = { schema: 1; profileId: string; createdAt: string; digest: string; data: Sections };

function validProfile(profile: string) {
  if (typeof profile !== 'string' || !/^[\w.-]{1,128}$/u.test(profile) || profile === '.' || profile === '..') {
    throw new Error('Invalid profile.');
  }
  return profile;
}

function string(value: unknown, maximum: number) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw new Error('Invalid text in library data.');
  }
  return value;
}

function date(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) {
    throw new Error('Invalid library timestamp.');
  }
  return value;
}

function id(value: unknown) {
  if (typeof value !== 'string' || !ID.test(value)) throw new Error('Invalid library identity.');
  return value;
}

function asObject(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid library data.');
  return input as Record<string, unknown>;
}

function uri(input: unknown, stripQuery = false) {
  const target = httpUrl(input);
  target.hash = '';
  if (stripQuery) target.search = '';
  return target.href;
}

export function bookmarkUrlWithoutCredentials(input: string) {
  const target = httpUrl(bookmarkAddress(input));
  target.hash = '';
  return target.href;
}

function digest(body: unknown) {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

function validateSections(value: unknown, importedHistory: boolean): Sections {
  const { history, bookmarks, folders } = asObject(value);
  if (!Array.isArray(history) || !Array.isArray(bookmarks) || !Array.isArray(folders) ||
      history.length > MAX_VISITS || bookmarks.length > MAX_BOOKMARKS || folders.length > MAX_FOLDERS) {
    throw new Error('The library counts exceed the allowed limits.');
  }
  const seen = new Set<string>();
  const folderList = folders.map((item: unknown): BookmarkFolder => {
    const row = asObject(item);
    const record = { id: id(row.id), title: string(row.title, 200), createdAt: date(row.createdAt),
      ...(row.parent === undefined ? {} : { parent: id(row.parent) }) };
    if (seen.has(record.id)) throw new Error('Duplicate folder identity.');
    seen.add(record.id);
    return record;
  });
  const byId = new Map(folderList.map((folder) => [folder.id, folder]));
  for (const item of folderList) {
    let parent = item.parent;
    let steps = 0;
    while (parent) {
      const container = byId.get(parent);
      if (!container || parent === item.id || ++steps > 24) throw new Error('Invalid bookmark folder hierarchy.');
      parent = container.parent;
    }
  }
  const bookmarkList = bookmarks.map((item: unknown): Bookmark => {
    const row = asObject(item);
    const record = { id: id(row.id), url: bookmarkAddress(httpUrl(row.url).href), title: string(row.title, 512), folder: string(row.folder, 512),
      createdAt: date(row.createdAt), ...(row.parent === undefined ? {} : { parent: id(row.parent) }) };
    if (seen.has(record.id) || (record.parent && !byId.has(record.parent))) throw new Error('Invalid bookmark identity or hierarchy.');
    seen.add(record.id);
    return record;
  });
  const visits = new Map<string, Visit>();
  for (const item of history) {
    const row = asObject(item);
    const record = { url: uri(row.url, importedHistory), title: string(row.title, 512), visitedAt: date(row.visitedAt) };
    const current = visits.get(record.url);
    if (!current || current.visitedAt < record.visitedAt) visits.set(record.url, record);
  }
  return { history: [...visits.values()], bookmarks: bookmarkList, folders: folderList };
}

export function readBackup(bytes: Buffer): Backup {
  if (bytes.length > MAX_BACKUP_BYTES) throw new Error('The portable backup exceeds 12 MiB.');
  const input = asObject(JSON.parse(bytes.toString('utf8')));
  if (input.schema !== SCHEMA || typeof input.profileId !== 'string' ||
      typeof input.createdAt !== 'string' || !Number.isFinite(Date.parse(input.createdAt)) ||
      typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/u.test(input.digest)) {
    throw new Error('Unsupported or corrupt portable backup.');
  }
  const profileId = validProfile(input.profileId);
  if (digest({ schema: SCHEMA, profileId, createdAt: input.createdAt, data: input.data }) !== input.digest) {
    throw new Error('The portable backup checksum does not match.');
  }
  return { schema: SCHEMA, profileId, createdAt: input.createdAt, digest: input.digest,
    data: validateSections(input.data, true) };
}

export class BrowserDataStore {
  private readonly db: DatabaseSync;

  constructor(root: string) {
    mkdirSync(root, { recursive: true });
    this.db = new DatabaseSync(path.join(root, 'browser-library.sqlite'), { enableForeignKeyConstraints: true });
    try {
      this.db.exec('PRAGMA busy_timeout = 2500; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF');
      const raw = this.db.prepare('PRAGMA user_version').get();
      if (raw?.user_version !== 0 && raw?.user_version !== SCHEMA) throw new Error('Unsupported browser library schema.');
      if (raw.user_version === 0) this.tx(() => {
        this.db.exec(`
          CREATE TABLE visits (
            profile TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL, visited_at INTEGER NOT NULL,
            PRIMARY KEY(profile,url)
          ) STRICT;
          CREATE INDEX visits_recent ON visits(profile,visited_at DESC);
          CREATE TABLE bookmarks (
            profile TEXT NOT NULL, id TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
            folder TEXT NOT NULL, created_at INTEGER NOT NULL, parent TEXT,
            PRIMARY KEY(profile,id)
          ) STRICT;
          CREATE INDEX bookmarks_recent ON bookmarks(profile,created_at DESC);
          CREATE TABLE folders (
            profile TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, parent TEXT,
            PRIMARY KEY(profile,id)
          ) STRICT;
          CREATE TABLE settings (
            profile TEXT NOT NULL, key TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(profile,key)
          ) STRICT;
          CREATE TABLE restore_rollback (
            profile TEXT NOT NULL PRIMARY KEY, json TEXT NOT NULL, created_at INTEGER NOT NULL
          ) STRICT;
          PRAGMA user_version = ${SCHEMA};
        `);
      });
      if (this.db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') {
        throw new Error('The browser library did not pass SQLite integrity validation.');
      }
      // Keep distinct search results in this process only. Never place their query strings in the WAL or backups.
      this.db.exec(`PRAGMA temp_store = MEMORY;
        CREATE TEMP TABLE live_visits(profile TEXT, url TEXT, base TEXT, title TEXT, visited_at INTEGER, PRIMARY KEY(profile,url));
        CREATE INDEX temp.live_path ON live_visits(profile,base,visited_at);`);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  saveSetting(profile: string, key: string, value: unknown) {
    const json = JSON.stringify(value);
    if (!/^[\w.-]{1,100}$/u.test(key) || !json || Buffer.byteLength(json) > 128 * 1024) throw new Error('Invalid settings data.');
    this.db.prepare('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(profile,key) DO UPDATE SET json=excluded.json')
      .run(validProfile(profile), key, json);
  }

  setting<T>(profile: string, key: string): T | undefined {
    const row = this.db.prepare('SELECT json FROM settings WHERE profile=? AND key=?').get(validProfile(profile), key);
    return row ? JSON.parse(String(row.json)) as T : undefined;
  }

  // Keep encrypted conversations separate from preference records and library backups.
  localChats(profile: string, update?: { id: string; encrypted?: Buffer }) {
    validProfile(profile);
    this.db.exec(`CREATE TABLE IF NOT EXISTS local_chats (
      profile TEXT NOT NULL, id TEXT NOT NULL, body BLOB NOT NULL, PRIMARY KEY(profile,id)
    ) STRICT`);
    if (update) this.tx(() => {
      if (!ID.test(update.id)) throw new Error('Invalid conversation.');
      this.db.prepare('DELETE FROM local_chats WHERE profile=? AND id=?').run(profile, update.id);
      if (!update.encrypted) return;
      const size = this.db.prepare('SELECT count(*) AS n, sum(length(body)) AS bytes FROM local_chats WHERE profile=?').get(profile);
      if (Number(size?.n) >= 100 || Number(size?.bytes) + update.encrypted.length > 8 * 1024 * 1024)
        throw new Error('Chat history is full. Export or delete an earlier chat.');
      this.db.prepare('INSERT INTO local_chats VALUES (?,?,?)').run(profile, update.id, update.encrypted);
    });
    return this.db.prepare('SELECT id, body FROM local_chats WHERE profile=? ORDER BY rowid DESC').all(profile) as
      { id: string; body: Uint8Array }[];
  }

  recordVisit(input: { profileId: string; url: string; title: string; privateMode: boolean; visitedAt?: number }) {
    if (input.privateMode) return;
    const address = sessionNavigationUrl(input.url);
    if (!address) return;
    const url = websiteDisplayUrl(address);
    const at = input.visitedAt ?? Date.now();
    const profile = validProfile(input.profileId);
    const title = (websiteDisplayUrl(input.title) || input.title).slice(0, 512).replace(/[\u0000-\u001f\u007f]/gu, '');
    this.tx(() => {
      this.db.prepare(`INSERT INTO visits VALUES (?,?,?,?) ON CONFLICT(profile,url) DO UPDATE SET
        title=CASE WHEN excluded.title <> '' AND excluded.visited_at>=visits.visited_at THEN excluded.title ELSE visits.title END,
        visited_at=MAX(excluded.visited_at,visits.visited_at)`).run(profile, url, title, at);
      if (url !== address) {
        this.db.prepare(`INSERT INTO live_visits VALUES(?,?,?,?,?) ON CONFLICT(profile,url) DO UPDATE SET
          title=excluded.title,visited_at=excluded.visited_at WHERE excluded.visited_at>=live_visits.visited_at`)
          .run(profile,address,url,title,at);
        this.db.prepare(`DELETE FROM live_visits WHERE rowid IN (SELECT rowid FROM live_visits
          WHERE profile=? ORDER BY visited_at DESC,rowid DESC LIMIT -1 OFFSET 256)`).run(profile);
      }
      this.db.prepare(`DELETE FROM visits WHERE profile=? AND url IN
        (SELECT url FROM visits WHERE profile=? ORDER BY visited_at DESC, url LIMIT -1 OFFSET ?)`)
        .run(profile, profile, MAX_VISITS);
    });
  }

  history(profile: string, query = '', limit = 100, live = true) {
    validProfile(profile);
    const boundedLimit = Math.min(Math.max(limit, 1), MAX_VISITS);
    const term = query.normalize('NFC').toLocaleLowerCase();
    const fromDisk = 'SELECT url,title,visited_at AS visitedAt FROM visits AS v WHERE profile=?';
    const source = live ? `${fromDisk} AND NOT EXISTS (SELECT 1 FROM live_visits l
      WHERE l.profile=v.profile AND l.base=v.url AND l.visited_at=v.visited_at)
      UNION ALL SELECT url,title,visited_at AS visitedAt FROM live_visits WHERE profile=?` : fromDisk;
    const rows = this.db.prepare(`${source} ORDER BY visitedAt DESC, url LIMIT ?`)
      .all(...(live ? [profile,profile] : [profile]),query ? MAX_VISITS : boundedLimit) as Visit[];
    return query ? rows.filter((row) => `${row.title} ${row.url}`.toLocaleLowerCase().includes(term)).slice(0, boundedLimit) : rows;
  }

  clearHistory(profile: string) {
    validProfile(profile);
    const count = this.history(profile, '', MAX_VISITS).length;
    this.tx(() => {
      this.db.prepare('DELETE FROM live_visits WHERE profile=?').run(profile);
      this.db.prepare('DELETE FROM visits WHERE profile=?').run(profile);
    });
    return count;
  }

  removeHistory(profile: string, entries: unknown[]) {
    validProfile(profile);
    if (!entries.length || entries.length > MAX_VISITS) throw new Error('Select history entries to remove.');
    const selected = entries.map(entry => {
      const { url, visitedAt } = asObject(entry);
      if (typeof visitedAt !== 'number' || !Number.isSafeInteger(visitedAt) || visitedAt < 0) throw new Error('Invalid history entry.');
      return { url: httpUrl(url).href, visitedAt };
    });
    let removed = 0;
    this.tx(() => {
      const remove = this.db.prepare('DELETE FROM visits WHERE profile=? AND url=? AND visited_at=?');
      const transient = this.db.prepare('DELETE FROM live_visits WHERE profile=? AND url=? AND visited_at=?');
      for (const { url, visitedAt } of selected) {
        if (transient.run(profile, url, visitedAt).changes) {
          removed++;
          const base = websiteDisplayUrl(url);
          if (remove.run(profile, base, visitedAt).changes) {
            this.db.prepare(`INSERT INTO visits SELECT profile,base,title,visited_at FROM live_visits
              WHERE profile=? AND base=? ORDER BY visited_at DESC LIMIT 1`).run(profile, base);
          }
        } else removed += Number(remove.run(profile, url, visitedAt).changes);
      }
    });
    return removed;
  }

  bookmarks(profile: string) {
    return (this.db.prepare(`SELECT id,url,title,folder,created_at AS createdAt,parent
      FROM bookmarks WHERE profile=? ORDER BY created_at DESC,id`).all(validProfile(profile)) as Array<Bookmark & { parent: string | null }>)
      .map(({ parent, ...row }) => ({ ...row, ...(parent ? { parent } : {}) }));
  }

  folders(profile: string) {
    return (this.db.prepare('SELECT id,title,created_at AS createdAt,parent FROM folders WHERE profile=? ORDER BY created_at,id')
      .all(validProfile(profile)) as Array<BookmarkFolder & { parent: string | null }>)
      .map(({ parent, ...row }) => ({ ...row, ...(parent ? { parent } : {}) }));
  }

  addBookmark(profile: string, input: { url: unknown; title: unknown; folder?: unknown; parent?: unknown }) {
    const url = bookmarkAddress(httpUrl(input.url).href);
    const row: Bookmark = { id: randomUUID(), url, title: string(input.title, 512).trim() || new URL(url).hostname,
      folder: string(input.folder ?? '', 512).trim(), createdAt: Date.now(), ...(input.parent ? { parent: id(input.parent) } : {}) };
    validProfile(profile);
    const existing = this.findBookmark(profile, url, input.folder === undefined && !row.parent ? undefined : row);
    if (existing) return existing;
    this.tx(() => {
      if (Number(this.db.prepare('SELECT count(*) AS count FROM bookmarks WHERE profile=?').get(profile)?.count) >= MAX_BOOKMARKS) {
        throw new Error('The bookmark limit was reached.');
      }
      if (row.parent && !this.db.prepare('SELECT id FROM folders WHERE profile=? AND id=?').get(profile, row.parent)) {
        throw new Error('The selected bookmark folder does not exist.');
      }
      this.putBookmark(profile, row);
    });
    return row;
  }

  findBookmark(profile: string, address: unknown, destination?: Pick<Bookmark, 'folder' | 'parent'>): Bookmark | undefined {
    const url = bookmarkAddress(httpUrl(address).href);
    const row = this.db.prepare(`SELECT id,url,title,folder,created_at AS createdAt,parent FROM bookmarks
      WHERE profile=? AND url=? AND (? IS NULL OR (folder=? AND parent IS ?)) ORDER BY created_at DESC,id LIMIT 1`)
      .get(validProfile(profile),url,destination?.folder ?? null,destination?.folder ?? null,destination?.parent ?? null) as
      (Bookmark & {parent: string | null}) | undefined;
    if (!row) return;
    const { parent, ...item } = row;
    return parent ? row : item;
  }

  moveBookmark(profile: string, itemId: unknown, folder: unknown) {
    const item = id(itemId);
    const destination = string(folder, 512).trim();
    const row = this.db.prepare('SELECT url FROM bookmarks WHERE profile=? AND id=?').get(validProfile(profile),item);
    if (!row) throw new Error('Bookmark not found in this profile.');
    if (this.db.prepare('SELECT 1 FROM bookmarks WHERE profile=? AND url=? AND folder=? AND parent IS NULL AND id<>?')
      .get(profile,row.url,destination,item)) throw new Error('Already bookmarked in this folder.');
    return this.db.prepare('UPDATE bookmarks SET folder=?,parent=NULL WHERE profile=? AND id=?')
      .run(destination,profile,item).changes > 0;
  }

  removeBookmark(profile: string, item: unknown) {
    return this.db.prepare('DELETE FROM bookmarks WHERE profile=? AND id=?').run(validProfile(profile), id(item)).changes > 0;
  }

  export(profile: string): Backup {
    const snapshot = this.snapshot(profile);
    const data = validateSections(snapshot, true);
    for (const item of data.bookmarks) {
      const target = new URL(item.url);
      // Keep ordinary explicitly bookmarked query values, while excluding common authentication parameters.
      for (const key of new Set(target.searchParams.keys())) {
        if (/^(?:access.?token|refresh.?token|id.?token|auth|authorization|code|password|passwd|session(?:id)?|sig(?:nature)?|jwt|api.?key)$/iu.test(key)) {
          target.searchParams.delete(key);
        }
      }
      item.url = target.href;
    }
    const result = { schema: SCHEMA as 1, profileId: validProfile(profile), createdAt: new Date().toISOString(), data };
    return { ...result, digest: digest(result) };
  }

  restore(profile: string, backup: Backup) {
    validProfile(profile);
    this.tx(() => {
      const previous = this.snapshot(profile);
      this.db.prepare(`INSERT INTO restore_rollback VALUES (?,?,?)
        ON CONFLICT(profile) DO UPDATE SET json=excluded.json,created_at=excluded.created_at`)
        .run(profile, JSON.stringify(previous), Date.now());
      this.replace(profile, validateSections(backup.data, false));
    });
  }

  rollback(profile: string) {
    return this.tx(() => {
      const record = this.db.prepare('SELECT json FROM restore_rollback WHERE profile=?').get(validProfile(profile));
      if (!record) return false;
      this.replace(profile, validateSections(JSON.parse(String(record.json)), false));
      this.db.prepare('DELETE FROM restore_rollback WHERE profile=?').run(profile);
      return true;
    });
  }

  importBookmarks(profile: string, records: { bookmarks: Bookmark[]; folders: BookmarkFolder[] }) {
    validProfile(profile);
    const addition = validateSections({ ...records, history: [] }, false);
    return this.tx(() => {
      const currentFolders = this.db.prepare('SELECT id,title,parent FROM folders WHERE profile=? ORDER BY rowid')
        .all(profile) as Array<{ id: string; title: string; parent: string | null }>;
      const currentBookmarks = this.bookmarks(profile);
      const ids = new Set([...currentFolders, ...currentBookmarks].map((row) => row.id));
      const claimId = (source: string) => {
        let candidate = source;
        while (ids.has(candidate)) candidate = randomUUID();
        ids.add(candidate);
        return candidate;
      };
      const folderGroups = new Map<string, string[]>();
      const children = new Map<string | undefined, BookmarkFolder[]>();
      const folderMap = new Map<string, string>();
      const folderKey = (title: string, parent?: string | null) => JSON.stringify([parent ?? '', title.normalize('NFC')]);
      for (const row of currentFolders) {
        const key = folderKey(row.title, row.parent);
        const group = folderGroups.get(key) ?? [];
        group.push(row.id);
        folderGroups.set(key, group);
      }
      for (const row of addition.folders) {
        const group = children.get(row.parent) ?? [];
        group.push(row);
        children.set(row.parent, group);
      }
      let folders = 0;
      const importFolders = (sourceParent?: string, parent?: string) => {
        // The occurrence number distinguishes identically named folders under the same parent.
        const occurrences = new Map<string, number>();
        for (const row of children.get(sourceParent) ?? []) {
          const key = folderKey(row.title, parent);
          const index = occurrences.get(key) ?? 0;
          occurrences.set(key, index + 1);
          let destination = folderGroups.get(key)?.[index];
          if (!destination) {
            if (currentFolders.length + folders >= MAX_FOLDERS) throw new Error('The combined bookmark folders exceed the limit.');
            destination = claimId(row.id);
            this.putFolder(profile, { ...row, id: destination, parent });
            folders++;
          }
          folderMap.set(row.id, destination);
          importFolders(row.id, destination);
        }
      };
      importFolders();

      const bookmarkKey = (row: Bookmark) => JSON.stringify([
        row.parent ?? '', row.parent ? '' : row.folder.normalize('NFC'), bookmarkUrlWithoutCredentials(row.url),
      ]);
      const keys = new Set(currentBookmarks.map(bookmarkKey));
      let imported = 0;
      let skipped = 0;
      for (const row of addition.bookmarks) {
        const bookmark = { ...row, url: bookmarkUrlWithoutCredentials(row.url),
          parent: row.parent ? folderMap.get(row.parent) : undefined };
        const key = bookmarkKey(bookmark);
        if (keys.has(key)) { skipped++; continue; }
        if (currentBookmarks.length + imported >= MAX_BOOKMARKS) throw new Error('The combined bookmarks exceed the limit.');
        this.putBookmark(profile, { ...bookmark, id: claimId(row.id) });
        keys.add(key);
        imported++;
      }
      return { imported, skipped, bookmarks: imported, folders };
    });
  }

  close() { this.db.close(); }

  syncJournal(profile: string) { return journal(this.db, validProfile(profile)); }

  syncView(profile: string, collection: 'bookmarks' | 'history'): LocalView {
    const read = () => collection === 'history'
      ? this.history(profile, '', MAX_VISITS, false).map(item => ({ id: hash(item.url), value: { ...item } }))
      : [...this.folders(profile).map(({id, ...row}) => ({id, value:{kind:'folder', ...row}})),
        ...this.bookmarks(profile).map(({id, ...row}) => ({id, value:{kind:'bookmark', ...row}}))];
    const rows = read();
    return { rows, commit: async (incoming, point, guard) => {
      const input: Record<string, unknown[]> = { folders: [], bookmarks: [], history: [] };
      for (const {id, value} of incoming) {
        if (collection === 'history') {
          if (typeof value.url !== 'string' || id !== hash(value.url) || websiteDisplayUrl(value.url) !== value.url) throw Error('invalid');
          input.history.push(value);
        } else if (value.kind === 'folder') input.folders.push({...value, id});
        else if (value.kind === 'bookmark' && typeof value.url === 'string' && bookmarkAddress(value.url) === value.url)
          input.bookmarks.push({...value, id});
        else throw Error('invalid');
      }
      const safe = validateSections(input, false);
      guard();
      this.tx(() => {
        if (JSON.stringify(read()) !== JSON.stringify(rows)) throw Error('changed');
        if (collection === 'history') {
          const keep = new Set(safe.history.map(item => item.url));
          for (const item of this.history(profile, '', MAX_VISITS, false)) {
            if (!keep.has(item.url)) {
              this.db.prepare('DELETE FROM live_visits WHERE profile=? AND base=?').run(profile, item.url);
              this.db.prepare('DELETE FROM visits WHERE profile=? AND url=?').run(profile, item.url);
            }
          }
          const put = this.db.prepare(`INSERT INTO visits VALUES (?,?,?,?) ON CONFLICT(profile,url)
            DO UPDATE SET title=excluded.title,visited_at=excluded.visited_at
            WHERE visits.title<>excluded.title OR visits.visited_at<>excluded.visited_at`);
          for (const item of safe.history) put.run(profile, item.url, item.title, item.visitedAt);
        } else {
          this.db.prepare('DELETE FROM bookmarks WHERE profile=?').run(profile);
          this.db.prepare('DELETE FROM folders WHERE profile=?').run(profile);
          for (const item of safe.folders) this.putFolder(profile, item);
          for (const item of safe.bookmarks) this.putBookmark(profile, item);
        }
        if (point) this.syncJournal(profile).save(point);
      });
    } };
  }

  private snapshot(profile: string): Sections {
    return { bookmarks: this.bookmarks(profile), folders: this.folders(profile), history: this.history(profile, '', MAX_VISITS, false) };
  }

  private replace(profile: string, sections: Sections) {
    for (const table of ['visits', 'live_visits', 'bookmarks', 'folders']) this.db.prepare(`DELETE FROM ${table} WHERE profile=?`).run(profile);
    const add = this.db.prepare('INSERT INTO visits VALUES (?,?,?,?)');
    for (const visit of sections.history) add.run(profile, visit.url, visit.title, visit.visitedAt);
    for (const folder of sections.folders) this.putFolder(profile, folder);
    for (const bookmark of sections.bookmarks) this.putBookmark(profile, bookmark);
  }

  private putFolder(profile: string, row: BookmarkFolder) {
    this.db.prepare('INSERT INTO folders VALUES (?,?,?,?,?)').run(profile, row.id, row.title, row.createdAt, row.parent ?? null);
  }

  private putBookmark(profile: string, row: Bookmark) {
    this.db.prepare('INSERT INTO bookmarks VALUES (?,?,?,?,?,?,?)')
      .run(profile, row.id, row.url, row.title, row.folder, row.createdAt, row.parent ?? null);
  }

  private tx<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
