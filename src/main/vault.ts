import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppData, BackupSection } from '../shared/contracts';
import { readSelectedFile } from './document-files';
import {
  assertKeys, choice, extensionKey, initialData, list, object, portableExtensions, unique, validateBookmarks,
  validateBookmarkFolders, validateData, validateHistory, validatePortableExtensions, validateSettings,
  validateShortcuts, validateThemes, validateWidgets, validateWorkspaces, validateKeepActiveTabs, workspaceId, type PortableExtension,
} from './vault-schema';

export { validateSettings, validateShortcuts, validateTheme, validateWidgets } from './vault-schema';

const databaseSchema = 1;
const backupVersion = 1;
const stateLimit = 16 * 1024 * 1024;
const backupLimit = 12 * 1024 * 1024;
const portableSections = ['settings', 'bookmarks', 'history', 'workspaces', 'themes', 'home', 'extensions'] as const;

interface SectionData {
  settings: AppData['settings'];
  bookmarks: Pick<AppData, 'bookmarks' | 'bookmarkFolders'>;
  history: AppData['history'];
  workspaces: Pick<AppData, 'workspaces' | 'workspaceId' | 'keepActiveTabs'>;
  themes: AppData['themes'];
  home: Pick<AppData, 'widgets' | 'shortcuts'>;
  extensions: PortableExtension[];
}

export interface BackupCandidate {
  readonly summary: {
    readonly createdAt: string;
    readonly sections: readonly BackupSection[];
    readonly extensionCount: number;
  };
}

function validatedSections(value: unknown): BackupSection[] {
  const sections = unique(list(value, portableSections.length, section => choice(section, portableSections, 'backup section'),
    'backup sections'), section => section, 'backup section');
  if (!sections.length) throw new Error('Select at least one backup section.');
  return sections;
}

function exportSections(data: AppData, selected: readonly BackupSection[]): Partial<SectionData> {
  const sections: SectionData = {
    settings: { ...data.settings, httpExceptions: [] },
    bookmarks: { bookmarks: validateBookmarks(data.bookmarks, true), bookmarkFolders: data.bookmarkFolders },
    history: validateHistory(data.history, true),
    workspaces: { workspaces: validateWorkspaces(data.workspaces, true), workspaceId: data.workspaceId, keepActiveTabs: data.keepActiveTabs },
    themes: data.themes,
    home: { widgets: data.widgets, shortcuts: validateShortcuts(data.shortcuts, true) },
    extensions: portableExtensions(data.extensions),
  };
  return Object.fromEntries(selected.map(section => [section, sections[section]]));
}

function importSections(input: Record<string, unknown>, sections: readonly BackupSection[]): Partial<SectionData> {
  assertKeys(input, sections, 'backup payload');
  const result: Partial<SectionData> = {};
  for (const section of sections) {
    const value = input[section];
    switch (section) {
      case 'settings': result.settings = validateSettings({ ...object(value, 'settings'), httpExceptions: [] }); break;
      case 'bookmarks': {
        const bookmarks = object(value, 'bookmarks');
        assertKeys(bookmarks, ['bookmarks', 'bookmarkFolders'], 'bookmarks');
        result.bookmarks = {
          bookmarks: validateBookmarks(bookmarks.bookmarks, true), bookmarkFolders: validateBookmarkFolders(bookmarks.bookmarkFolders),
        };
        break;
      }
      case 'history': result.history = validateHistory(value, true); break;
      case 'workspaces': {
        const workspace = object(value, 'workspaces');
        assertKeys(workspace, ['workspaceId', 'workspaces', ...(Object.hasOwn(workspace, 'keepActiveTabs') ? ['keepActiveTabs'] : [])], 'workspaces');
        const workspaces = validateWorkspaces(workspace.workspaces, true);
        result.workspaces = { workspaces, workspaceId: workspaceId(workspace.workspaceId, workspaces),
          keepActiveTabs: validateKeepActiveTabs(workspace.keepActiveTabs, workspaces) };
        break;
      }
      case 'themes': result.themes = validateThemes(value); break;
      case 'home': {
        const home = object(value, 'home layout');
        assertKeys(home, ['widgets', 'shortcuts'], 'home layout');
        result.home = { widgets: validateWidgets(home.widgets), shortcuts: validateShortcuts(home.shortcuts, true) };
        break;
      }
      case 'extensions': result.extensions = validatePortableExtensions(value); break;
    }
  }
  return result;
}

function digest(content: unknown): Buffer<ArrayBufferLike> {
  return createHash('sha256').update(JSON.stringify(content)).digest();
}

function assertShapeLimits(value: unknown): void {
  const pending = [{ value, depth: 0, key: '' }];
  let count = 0;
  while (pending.length) {
    const entry = pending.pop()!;
    if (++count > 400_000 || entry.depth > 12) throw new Error('The backup exceeds its structural limits.');
    if (typeof entry.value !== 'object' || entry.value === null) continue;
    const children = Object.entries(entry.value);
    const limit = Array.isArray(entry.value) ? 5000 : entry.depth === 1 && entry.key === 'settings' ? 40 : 20;
    if (children.length > limit) throw new Error('The backup exceeds its structural limits.');
    for (const [key, child] of children) pending.push({ value: child, depth: entry.depth + 1, key });
  }
}

function encodeState(data: AppData): string {
  const snapshot = JSON.stringify(data);
  if (Buffer.byteLength(snapshot) > stateLimit) throw new Error('The application data exceeds the Local Vault size limit.');
  return snapshot;
}

class StagedBackup implements BackupCandidate {
  public readonly summary: BackupCandidate['summary'];

  constructor(createdAt: string, sections: readonly BackupSection[], extensionCount: number) {
    this.summary = Object.freeze({ createdAt, sections: Object.freeze([...sections]), extensionCount });
    Object.freeze(this);
  }
}

export class Vault {
  private readonly db: DatabaseSync;
  private readonly staged = new WeakMap<BackupCandidate, Partial<SectionData>>();

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(join(directory, 'vault.sqlite'));
    try {
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
      if (version !== 0 && version !== databaseSchema) {
        throw new Error('This version of Sapifortis cannot open the Local Vault schema.');
      }
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 1500');
      if (version === 0) {
        this.transaction(() => {
          this.db.exec(`
            CREATE TABLE vault_snapshot (
              kind TEXT PRIMARY KEY CHECK (kind IN ('live', 'previous-restore')),
              snapshot TEXT NOT NULL
            ) STRICT;
            PRAGMA user_version = ${databaseSchema};
          `);
        });
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private transaction(operation: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      operation();
      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private read(kind: 'live' | 'previous-restore'): AppData | null {
    const row = this.db.prepare(`
      SELECT CASE WHEN length(CAST(snapshot AS BLOB)) <= ? THEN snapshot ELSE NULL END AS snapshot
      FROM vault_snapshot WHERE kind = ?
    `).get(stateLimit, kind);
    if (!row) return null;
    if (typeof row.snapshot !== 'string') throw new Error('The Local Vault snapshot exceeds the size limit.');
    return validateData(JSON.parse(row.snapshot));
  }

  private write(kind: 'live' | 'previous-restore', snapshot: string): void {
    this.db.prepare(`
      INSERT INTO vault_snapshot (kind, snapshot) VALUES (?, ?)
      ON CONFLICT(kind) DO UPDATE SET snapshot = excluded.snapshot
    `).run(kind, snapshot);
  }

  load(): AppData {
    return this.read('live') ?? initialData();
  }

  loadRecovery(): AppData | null {
    return this.read('previous-restore');
  }

  save(data: AppData): void {
    const snapshot = encodeState(validateData(data));
    this.transaction(() => this.write('live', snapshot));
  }

  clearHistory(data: AppData, profile: string): AppData {
    const updated = validateData({ ...data, history: data.history.filter(item => item.profile !== profile) });
    const snapshot = encodeState(updated);
    this.transaction(() => {
      const recovery = this.read('previous-restore');
      if (recovery) {
        recovery.history = recovery.history.filter(item => item.profile !== profile);
        this.write('previous-restore', encodeState(recovery));
      }
      this.write('live', snapshot);
    });
    return updated;
  }

  close(): void {
    this.db.close();
  }

  async exportBackup(path: string, data: AppData, sections: readonly BackupSection[] = portableSections): Promise<void> {
    if (extname(path).toLowerCase() !== '.json') throw new Error('Save a Sapifortis backup as a JSON file.');
    const selected = validatedSections(sections);
    const snapshot = validateData(data);
    const body = {
      version: backupVersion, createdAt: new Date().toISOString(), sections: selected,
      payload: exportSections(snapshot, selected),
    };
    const archive = JSON.stringify({ format: 'sapifortis-backup', ...body, sha256: digest(body).toString('hex') });
    if (Buffer.byteLength(archive) > backupLimit) throw new Error('The selected backup exceeds 12 MiB. Choose fewer sections.');
    const temporary = join(dirname(path), `.sapifortis-${randomUUID()}.tmp`);
    const file = await open(temporary, 'wx', 0o600);
    try {
      try {
        await file.writeFile(archive, 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async readBackup(path: string): Promise<BackupCandidate> {
    if (extname(path).toLowerCase() !== '.json') throw new Error('Choose a Sapifortis JSON backup.');
    const archive = await readSelectedFile(path, backupLimit, 'backup');
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(archive));
    } catch {
      throw new Error('The backup is not valid UTF-8 JSON.');
    }
    const data = object(parsed, 'backup');
    assertKeys(data, ['format', 'version', 'createdAt', 'sections', 'payload', 'sha256'], 'backup');
    if (data.format !== 'sapifortis-backup' || data.version !== backupVersion) {
      throw new Error('This version of Sapifortis cannot restore the backup format.');
    }
    const createdAt = data.createdAt;
    if (typeof createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(createdAt) ||
        !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt) {
      throw new Error('The backup has an invalid creation date.');
    }
    const sections = validatedSections(data.sections);
    const raw = object(data.payload, 'backup payload');
    assertShapeLimits(raw);
    const payload = importSections(raw, sections);
    if (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(data.sha256) ||
        !timingSafeEqual(Buffer.from(data.sha256, 'hex'), digest({ version: data.version, createdAt, sections, payload: raw }))) {
      throw new Error('The backup checksum failed.');
    }
    const candidate = new StagedBackup(createdAt, sections, payload.extensions?.length ?? 0);
    this.staged.set(candidate, payload);
    return candidate;
  }

  restore(candidate: BackupCandidate, current: AppData): AppData {
    const payload = this.staged.get(candidate);
    if (!payload) throw new Error('Select and verify a backup before restoring it.');
    const previous = validateData(current);
    const extensions = [...previous.extensions];
    const installed = new Set(extensions.map(extensionKey));
    for (const entry of payload.extensions ?? []) {
      if (installed.has(extensionKey(entry))) continue;
      extensions.push({
        ...entry, key: randomUUID(), enabled: false, path: '', error: 'Select the unpacked extension again to install it.',
      });
    }
    const updated = validateData({
      ...previous, ...payload.bookmarks, ...payload.workspaces, ...payload.home,
      settings: payload.settings ? { ...payload.settings, httpExceptions: previous.settings.httpExceptions } : previous.settings,
      history: payload.history ?? previous.history,
      themes: payload.themes ?? previous.themes, extensions,
    });
    const oldSnapshot = encodeState(previous);
    const newSnapshot = encodeState(updated);
    this.transaction(() => {
      this.write('previous-restore', oldSnapshot);
      this.write('live', newSnapshot);
    });
    this.staged.delete(candidate);
    return updated;
  }
}
