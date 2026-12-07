import { createHash } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { webUrl } from './policy';

export const passwordFileLimit = 4 * 1024 * 1024;
export const passwordLimit = 2000;
const format = 'sapifortis-passwords';
const archivePrefix = Buffer.from('Sapifortis-Passwords-1\n', 'ascii');

interface Login {
  url: string;
  username: string;
  password: string;
}

interface Cipher {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string }>;
}

export class PasswordFormatError extends Error {
  constructor() { super('Unsupported password transfer format'); }
}

export function passwordEntry(url: unknown, username: unknown, password: unknown): Login | null {
  const address = typeof url === 'string' ? webUrl(url) : null;
  if (!address || typeof username !== 'string' || typeof password !== 'string' ||
    !password || username.length > 1024 || password.length > 4096 || username.includes('\0') || password.includes('\0')) return null;
  return { url: new URL(address).origin + '/', username, password };
}

function* csvRows(text: string): Generator<string[]> {
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (text[index + 1] === '"') { field += '"'; ++index; }
      else { quoted = false; closedQuote = true; }
    } else if (character === ',' || character === '\r' || character === '\n') {
      row.push(field);
      if (row.length > 24) throw new PasswordFormatError();
      field = '';
      closedQuote = false;
      if (character !== ',') {
        if (character === '\r' && text[index + 1] === '\n') ++index;
        if (row.length > 1 || row[0]) yield row;
        row = [];
      }
    } else if (character === '"') {
      if (field || closedQuote) throw new PasswordFormatError();
      quoted = true;
    } else {
      if (closedQuote) throw new PasswordFormatError();
      field += character;
    }
    if (field.length > 16_384) throw new PasswordFormatError();
  }
  if (quoted) throw new PasswordFormatError();
  if (row.length || field || closedQuote) yield [...row, field];
}

export function readPasswordCsv(bytes: Buffer) {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new PasswordFormatError(); }
  const records = csvRows(text);
  const header = records.next().value as string[] | undefined;
  const columns = header?.map((entry) => entry.trim().toLowerCase());
  if (!columns || new Set(columns).size !== columns.length) throw new PasswordFormatError();
  const [url, username, password] = ['url', 'username', 'password'].map((name) => columns.indexOf(name));
  if (url < 0 || username < 0 || password < 0) throw new PasswordFormatError();
  const logins: Login[] = [];
  let rejected = 0;
  for (const row of records) {
    if (logins.length + rejected >= passwordLimit || row.length !== columns.length) throw new PasswordFormatError();
    const entry = passwordEntry(row[url], row[username], row[password]);
    if (entry) logins.push(entry);
    else ++rejected;
  }
  return { logins, rejected };
}

function readBundle(value: string): Login[] {
  let input: unknown;
  try { input = JSON.parse(value); } catch { throw new PasswordFormatError(); }
  if (!input || typeof input !== 'object' || !('format' in input) || input.format !== format ||
      !('version' in input) || input.version !== 1 || !('logins' in input) || !Array.isArray(input.logins) ||
      input.logins.length > passwordLimit) throw new PasswordFormatError();
  return input.logins.map((row) => {
    const entry = row && typeof row === 'object' ? passwordEntry(row.url, row.username, row.password) : null;
    if (!entry) throw new PasswordFormatError();
    return entry;
  });
}

function loginKey(entry: Login): string {
  return JSON.stringify([entry.url, entry.username]);
}

export function mergeLogins(existing: readonly Login[], incoming: readonly Login[]) {
  const logins = [...existing];
  const keys = new Set(logins.map(loginKey));
  let duplicates = 0;
  let skipped = 0;
  for (const entry of incoming) {
    const key = loginKey(entry);
    if (keys.has(key)) { ++duplicates; continue; }
    if (logins.length >= passwordLimit) { ++skipped; continue; }
    keys.add(key);
    logins.push(entry);
  }
  return { logins, duplicates, skipped, added: logins.length - existing.length };
}

export class PasswordVault {
  private database: DatabaseSync | undefined;

  constructor(private readonly directory: string, private readonly cipher: Cipher) {}

  private storage(profile: string): DatabaseSync {
    if (!/^(?:shared|workspace-[a-z\d-]{1,100})$/iu.test(profile)) throw new PasswordFormatError();
    if (!this.database) {
      const database = new DatabaseSync(path.join(this.directory, 'credentials.sqlite'), { allowExtension: false });
      try {
        database.exec('PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF');
        database.exec('CREATE TABLE IF NOT EXISTS profile_passwords (profile TEXT PRIMARY KEY, secret BLOB NOT NULL) STRICT');
        this.database = database;
      } catch (error) { database.close(); throw error; }
    }
    return this.database;
  }

  private wrapped(profile: string): Buffer | null {
    const row = this.storage(profile).prepare('SELECT CASE WHEN length(secret) <= ? THEN secret ELSE NULL END AS secret FROM profile_passwords WHERE profile = ?')
      .get(passwordFileLimit, profile);
    if (!row) return null;
    if (!(row.secret instanceof Uint8Array)) throw new PasswordFormatError();
    return Buffer.from(row.secret);
  }

  private revision(wrapped: Buffer | null): string {
    return wrapped ? createHash('sha256').update(wrapped).digest('hex') : '';
  }

  private async decrypt(wrapped: Buffer): Promise<Login[]> {
    if (process.platform !== 'win32' || !await this.cipher.isAsyncEncryptionAvailable()) throw new PasswordFormatError();
    return readBundle((await this.cipher.decryptStringAsync(wrapped)).result);
  }

  private async encrypt(logins: readonly Login[]): Promise<Buffer> {
    if (process.platform !== 'win32' || !await this.cipher.isAsyncEncryptionAvailable()) throw new PasswordFormatError();
    const data = JSON.stringify({ format, version: 1, logins });
    if (Buffer.byteLength(data) > passwordFileLimit - 1024) throw new PasswordFormatError();
    const wrapped = await this.cipher.encryptStringAsync(data);
    if (!wrapped.length || wrapped.length > passwordFileLimit - archivePrefix.length) throw new PasswordFormatError();
    return wrapped;
  }

  async load(profile: string) {
    const wrapped = this.wrapped(profile);
    return { revision: this.revision(wrapped), logins: wrapped ? await this.decrypt(wrapped) : [] };
  }

  async readArchive(bytes: Buffer): Promise<Login[]> {
    if (!bytes.subarray(0, archivePrefix.length).equals(archivePrefix) || bytes.length <= archivePrefix.length ||
        bytes.length > passwordFileLimit) throw new PasswordFormatError();
    return this.decrypt(bytes.subarray(archivePrefix.length));
  }

  async archive(logins: readonly Login[]): Promise<Buffer> {
    return Buffer.concat([archivePrefix, await this.encrypt(logins)]);
  }

  async save(profile: string, revision: string, logins: readonly Login[], authorized: () => boolean): Promise<boolean> {
    const wrapped = await this.encrypt(logins);
    if (!authorized()) return false;
    const database = this.storage(profile);
    database.exec('BEGIN IMMEDIATE');
    try {
      if (this.revision(this.wrapped(profile)) !== revision) return false;
      database.prepare('INSERT INTO profile_passwords (profile, secret) VALUES (?, ?) ON CONFLICT(profile) DO UPDATE SET secret=excluded.secret')
        .run(profile, wrapped);
      database.exec('COMMIT');
      return true;
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
    }
  }

  close(): void {
    this.database?.close();
    this.database = undefined;
  }
}
