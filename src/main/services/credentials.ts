import { health } from '../platform/security-policy';
import { app, dialog, safeStorage, type BaseWindow, type WebFrameMain } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { credentialForm, type AddressFields } from './credential-form.js';
import type { BrowserDataStore } from './data-store.js';
import type { ServiceContext } from './downloads.js';
import { readPasswordCsv, writePasswordCsv, type PasswordCsvRow } from './password-csv.js';

type Settings = { offerSave: boolean; fillPasswords: boolean; fillAddresses: boolean };
type Login = { username: string; password: string };
type RecordRow = { id: string; origin: string; metadata: Uint8Array; secret: Uint8Array | null };
type Kind = 'password' | 'address';
type Context = () => ServiceContext;
type Page = {
  profile: string;
  frame: WebFrameMain;
  contents: NonNullable<ServiceContext['activeContents']>;
  href: string;
  origin: string;
};
type Selection = Page & { documentId: number; token: string; expiresAt: number };
type FormProbe = { documentId: number; login: boolean; address: boolean };
type PreparedImport = { id: string; origin: string; metadata: Buffer; secret: Buffer; replace: boolean };
type ImportTicket = { token: string; profile: string; vaultVersion: string; expiresAt: number; entries: PreparedImport[];
  duplicate: number; invalid: number };
const defaults: Settings = { offerSave: true, fillPasswords: true, fillAddresses: true };
const emptySuggestions = { origin: null, pageToken: null, canCapture: false, passwords: [], addresses: [] };
const settingKey = 'credential-settings';
const exclusionKey = 'credential-exclusions';
const formWorld = 1012;
const maxRecords = 500;
const maxExclusions = 200;
const importLifetime = 5 * 60_000;
const promptText = {
  'en-US': { title: 'Sapifortis Password Manager', saveQuestion: 'Save this password?', updateQuestion: 'Update this saved password?',
    cancel: 'Cancel', save: 'Save', update: 'Update' },
  tr: { title: 'Sapifortis Parola Yöneticisi', saveQuestion: 'Bu parola kaydedilsin mi?', updateQuestion: 'Kayıtlı parola güncellensin mi?',
    cancel: 'İptal', save: 'Kaydet', update: 'Güncelle' },
  sv: { title: 'Sapifortis lösenordshanterare', saveQuestion: 'Vill du spara lösenordet?', updateQuestion: 'Vill du uppdatera det sparade lösenordet?',
    cancel: 'Avbryt', save: 'Spara', update: 'Uppdatera' },
};
const csvText = {
  'en-US': { importTitle: 'Import passwords from CSV', exportTitle: 'Export passwords to CSV', fileType: 'Password CSV',
    warning: 'Export passwords as plain text?', detail: 'Anyone who can read the CSV can see the passwords. Keep it private. Import it into a password manager and avoid opening it in a spreadsheet.',
    cancel: 'Cancel', export: 'Continue to export' },
  tr: { importTitle: 'CSV dosyasından parola aktar', exportTitle: 'Parolaları CSV olarak dışa aktar', fileType: 'Parola CSV dosyası',
    warning: 'Parolalar düz metin olarak dışa aktarılsın mı?', detail: 'CSV dosyasına erişebilen herkes parolaları görebilir. Dosyayı gizli tutun. Bir parola yöneticisine aktarın ve elektronik tablo uygulamasında açmaktan kaçının.',
    cancel: 'İptal', export: 'Dışa aktarmaya devam et' },
  sv: { importTitle: 'Importera lösenord från CSV', exportTitle: 'Exportera lösenord till CSV', fileType: 'CSV-fil med lösenord',
    warning: 'Exportera lösenorden som klartext?', detail: 'Alla som har tillgång till CSV-filen kan läsa lösenorden. Håll filen privat. Importera den till en lösenordshanterare och undvik att öppna den i ett kalkylprogram.',
    cancel: 'Avbryt', export: 'Fortsätt exportera' },
};

function siteOrigin(value: unknown, allowPath = false, allowHttp = false): string {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('Enter a valid HTTPS site.');
  let site: URL;
  try { site = new URL(value); } catch { throw new Error('Enter a valid HTTPS site.'); }
  const webProtocol = site.protocol === 'https:' || allowHttp && site.protocol === 'http:';
  if (!webProtocol || site.username || site.password ||
    !allowPath && (site.pathname !== '/' || site.search || site.hash)) throw new Error('Enter a valid HTTPS site origin.');
  return site.origin;
}

function idValue(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/u.test(value)) {
    throw new Error('Invalid saved entry.');
  }
  return value;
}

function text(value: unknown, max: number, trim = true) {
  if (typeof value !== 'string' || value.length > max || /\p{Cc}/u.test(value.replace(/[\r\n\t]/gu, ''))) {
    throw new Error('Invalid autofill field.');
  }
  return trim ? value.trim() : value;
}

function loginOf(input: Record<string, unknown>, allowEmptyUsername = false): Login {
  const username = text(input.username, 320);
  const password = text(input.password, 4096, false);
  if (!allowEmptyUsername && !username || !password || /[\r\n\t\p{Cf}]/u.test(username) || /[\r\n]/u.test(password)) {
    throw new Error('Enter a username and password for this site.');
  }
  return { username, password };
}

function addressOf(input: Record<string, unknown>): AddressFields {
  const address = {
    name: text(input.name ?? '', 256),
    email: text(input.email ?? '', 320),
    telephone: text(input.telephone ?? '', 64),
    streetAddress: text(input.streetAddress ?? '', 1024),
    addressLevel2: text(input.addressLevel2 ?? '', 128),
    addressLevel1: text(input.addressLevel1 ?? '', 128),
    postalCode: text(input.postalCode ?? '', 32),
    country: text(input.country ?? '', 128),
  };
  if (!address.name || Object.entries(address).some(([key, value]) => key !== 'streetAddress' && /[\r\n\t]/u.test(value))) {
    throw new Error('Enter a name for this address profile.');
  }
  return address;
}

function pageOf(owner: ServiceContext): Page | undefined {
  const contents = owner.activeContents;
  if (owner.privateMode || owner.window.isDestroyed() || !owner.window.isFocused() || !contents || contents.isDestroyed() ||
      contents.session !== owner.session || contents.isLoadingMainFrame()) return;
  const href = contents.getURL();
  try {
    const frame = contents.mainFrame;
    if (!frame || frame.isDestroyed() || frame.detached || frame.url !== href) return;
    return { profile: owner.profileId, contents, frame, href, origin: siteOrigin(href, true) };
  } catch { return; }
}

function samePage(left: Page, right: Page | undefined) {
  return right && left.profile === right.profile && left.frame === right.frame &&
    left.contents === right.contents && left.href === right.href;
}

export class CredentialService {
  private database?: DatabaseSync;
  private closed = false;
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly selections = new WeakMap<BaseWindow, Selection>();
  private readonly selectionRequests = new WeakMap<BaseWindow, object>();
  private readonly prompting = new WeakSet<BaseWindow>();
  private importTickets = new WeakMap<BaseWindow, ImportTicket>();
  private readonly transferring = new WeakSet<BaseWindow>();

  constructor(private readonly dataRoot: string, private readonly data: BrowserDataStore,
    private readonly notify: (profile: string, event: string, value: unknown) => void,
    private readonly locale?: (profile: string) => Promise<string>,
    private readonly authorizeExport?: (owner: ServiceContext, locale: string) => Promise<boolean>) {}

  private get db() {
    if (this.closed) throw new Error('The autofill service is closed.');
    if (this.database) return this.database;
    const database = new DatabaseSync(path.join(this.dataRoot, 'browser-vault.sqlite'));
    try {
      database.exec(`
        PRAGMA busy_timeout = 2500;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA trusted_schema = OFF;
        CREATE TABLE IF NOT EXISTS autofill (
          profile TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, origin TEXT NOT NULL,
          metadata BLOB NOT NULL, secret BLOB, changed_at INTEGER NOT NULL,
          PRIMARY KEY (profile, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS autofill_origin ON autofill(profile, kind, origin);
      `);
      this.database = database;
      return database;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  private settings(profile: string) {
    return { ...defaults, ...this.data.setting<Partial<Settings>>(profile, settingKey) };
  }

  private exclusions(profile: string) {
    return this.data.setting<string[]>(profile, exclusionKey) ?? [];
  }

  private async isAvailable() {
    return process.platform === 'win32' && await safeStorage.isAsyncEncryptionAvailable().catch(() => false);
  }

  private async requireStorage() {
    if (!await this.isAvailable()) throw new Error('Windows secure storage is unavailable.');
  }

  private async encode(value: string) {
    try { return await safeStorage.encryptStringAsync(value); }
    catch { throw new Error('The record could not be encrypted.'); }
  }

  private async decode(value: Uint8Array) {
    try { return (await safeStorage.decryptStringAsync(Buffer.from(value))).result; }
    catch { throw new Error('The saved record could not be opened.'); }
  }

  private rows(profile: string, kind: Kind, origin?: string) {
    return (origin ? this.db.prepare(`SELECT id, origin, metadata, secret FROM autofill WHERE profile=? AND kind=? AND origin=?
      ORDER BY changed_at DESC, id`).all(profile, kind, origin) :
      this.db.prepare(`SELECT id, origin, metadata, secret FROM autofill WHERE profile=? AND kind=?
        ORDER BY changed_at DESC, id`).all(profile, kind)) as RecordRow[];
  }

  private row(profile: string, kind: Kind, id: string) {
    return this.db.prepare('SELECT id, origin, metadata, secret FROM autofill WHERE profile=? AND kind=? AND id=?')
      .get(profile, kind, id) as RecordRow | undefined;
  }

  private async passwords(profile: string, origin?: string) {
    return Promise.all(this.rows(profile, 'password', origin).map(async ({ id, origin, metadata }) =>
      ({ id, origin, username: await this.decode(metadata) })));
  }

  private async addresses(profile: string) {
    return Promise.all(this.rows(profile, 'address').map(async ({ id, metadata }) =>
      ({ id, ...addressOf(JSON.parse(await this.decode(metadata))) })));
  }

  private queue<T>(profile: string, work: () => Promise<T> | T): Promise<T> {
    const next = (this.pending.get(profile) ?? Promise.resolve()).catch(() => undefined).then(work);
    this.pending.set(profile, next);
    return next.finally(() => { if (this.pending.get(profile) === next) this.pending.delete(profile); });
  }

  private changed(profile: string) {
    this.notify(profile, 'credentials.state', {});
    return { saved: true };
  }

  private put(profile: string, kind: Kind, id: string, origin: string, metadata: Buffer, secret: Uint8Array | null) {
    this.db.prepare(`INSERT INTO autofill (profile,id,kind,origin,metadata,secret,changed_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(profile,id) DO UPDATE SET origin=excluded.origin,metadata=excluded.metadata,
        secret=excluded.secret,changed_at=excluded.changed_at`).run(profile, id, kind, origin, metadata, secret, Date.now());
  }

  private write(profile: string, kind: Kind, id: string, origin: string, metadata: Buffer, secret: Uint8Array | null) {
    this.put(profile, kind, id, origin, metadata, secret);
    return this.changed(profile);
  }

  private checkCapacity(profile: string, kind: Kind) {
    if (Number(this.db.prepare('SELECT count(*) AS count FROM autofill WHERE profile=? AND kind=?').get(profile, kind)?.count) >= maxRecords) {
      throw new Error('The saved entry limit was reached.');
    }
  }

  private async storePassword(profile: string, input: Record<string, unknown>) {
    await this.requireStorage();
    let existing: RecordRow | undefined;
    const id = input.id === undefined ? undefined : idValue(input.id);
    if (id) {
      existing = this.row(profile, 'password', id);
      if (!existing) throw new Error('The saved password no longer exists.');
    }
    const origin = siteOrigin(input.origin, false, existing?.origin.startsWith('http://'));
    const username = text(input.username, 320);
    const allowEmptyUsername = !username && existing !== undefined && await this.decode(existing.metadata) === '';
    if (!username && !allowEmptyUsername || /[\r\n\t\p{Cf}]/u.test(username)) throw new Error('Enter a username.');
    const preserve = input.password === undefined && existing?.origin === origin && existing.secret;
    const secret = preserve || await this.encode(loginOf(input, allowEmptyUsername).password);
    const duplicate = (await this.passwords(profile, origin)).find(account => account.username === username && account.id !== id);
    if (duplicate) throw new Error('This site already has a saved entry for that username.');
    if (!existing) this.checkCapacity(profile, 'password');
    return this.write(profile, 'password', id ?? randomUUID(), origin, await this.encode(username), secret);
  }

  private async storeAddress(profile: string, input: Record<string, unknown>) {
    await this.requireStorage();
    const id = input.id === undefined ? randomUUID() : idValue(input.id);
    if (input.id !== undefined && !this.row(profile, 'address', id)) throw new Error('The address profile no longer exists.');
    if (input.id === undefined) this.checkCapacity(profile, 'address');
    return this.write(profile, 'address', id, '', await this.encode(JSON.stringify(addressOf(input))), null);
  }

  private async runPage<T>(page: Page, command: Parameters<typeof credentialForm>[0]): Promise<T | null> {
    try {
      return await page.contents.executeJavaScriptInIsolatedWorld(formWorld, [{
        code: `(${credentialForm.toString()})(${JSON.stringify(command)})`,
      }]) as T | null;
    } catch { return null; }
  }

  private async suggestions(owner: ServiceContext, context: Context) {
    const page = pageOf(owner);
    const request = {};
    const window = owner.window;
    this.selectionRequests.set(window, request);
    this.selections.delete(window);
    if (!page || !await this.isAvailable() || !samePage(page, pageOf(context()))) return emptySuggestions;
    const form = await this.runPage<FormProbe>(page, { mode: 'probe', href: page.href });
    if (!form || !Number.isFinite(form.documentId) || !samePage(page, pageOf(context()))) return emptySuggestions;
    const settings = this.settings(page.profile);
    const excluded = this.exclusions(page.profile).includes(page.origin);
    const [passwords, addresses] = await Promise.all([
      settings.fillPasswords && form.login && !excluded ? this.passwords(page.profile, page.origin) : [],
      settings.fillAddresses && form.address && !excluded ? this.addresses(page.profile) : [],
    ]);
    if (!samePage(page, pageOf(context())) || this.selectionRequests.get(window) !== request) return emptySuggestions;
    const token = randomUUID();
    this.selections.set(window, { ...page, documentId: form.documentId, token, expiresAt: Date.now() + 120_000 });
    return { origin: page.origin, pageToken: token, canCapture: settings.offerSave && form.login && !excluded, passwords, addresses };
  }

  private selection(owner: ServiceContext, input: Record<string, unknown>, context: Context) {
    const page = this.selections.get(owner.window);
    if (!page || page.token !== input.pageToken || Date.now() > page.expiresAt || !samePage(page, pageOf(context()))) {
      throw new Error('The page changed. Open autofill again.');
    }
    this.selections.delete(owner.window);
    return page;
  }

  private async fill(owner: ServiceContext, input: Record<string, unknown>, context: Context) {
    const page = this.selection(owner, input, context);
    const type = input.type;
    if (type !== 'password' && type !== 'address') throw new Error('Invalid autofill source.');
    return this.queue(page.profile, async () => {
      const enabled = () => {
        const settings = this.settings(page.profile);
        return (type === 'password' ? settings.fillPasswords : settings.fillAddresses) &&
          !this.exclusions(page.profile).includes(page.origin) && samePage(page, pageOf(context()));
      };
      if (!enabled()) throw new Error('Autofill is unavailable for this page.');
      const current = this.row(page.profile, type, idValue(input.id));
      if (!current || type === 'password' && (current.origin !== page.origin || !current.secret)) {
        throw new Error('The entry is unavailable for this site.');
      }
      await this.requireStorage();
      const binding = { href: page.href, documentId: page.documentId };
      if (!await this.runPage<FormProbe>(page, { mode: 'probe', ...binding }) || !enabled()) {
        throw new Error('The page changed. Open autofill again.');
      }
      const command = type === 'password' && current.secret ?
        { mode: 'password' as const, ...binding, login: { username: await this.decode(current.metadata), password: await this.decode(current.secret) } } :
        { mode: 'address' as const, ...binding, address: addressOf(JSON.parse(await this.decode(current.metadata))) };
      if (!enabled()) throw new Error('Autofill is unavailable for this page.');
      const result = await this.runPage<{ filled: number }>(page, command);
      if (!result) throw new Error('The page changed. Open autofill again.');
      return result;
    });
  }

  private async capture(owner: ServiceContext, input: Record<string, unknown>, context: Context) {
    const page = this.selection(owner, input, context);
    const eligible = () => this.settings(page.profile).offerSave && !this.exclusions(page.profile).includes(page.origin) &&
      samePage(page, pageOf(context()));
    if (this.prompting.has(owner.window) || !eligible()) return { saved: false };
    this.prompting.add(owner.window);
    try {
      await this.requireStorage();
      if (!eligible()) return { saved: false };
      const raw = await this.runPage<Login>(page, { mode: 'capture', href: page.href, documentId: page.documentId });
      if (!raw || !eligible()) return { saved: false };
      const login = loginOf(raw);
      const existing = (await this.passwords(page.profile, page.origin)).find(account => account.username === login.username);
      const language = await this.locale?.(page.profile).catch(() => 'en-US');
      const labels = language === 'tr' || language === 'sv' ? promptText[language] : promptText['en-US'];
      if (!eligible()) return { saved: false };
      const { response } = await dialog.showMessageBox(owner.window, {
        type: 'question', title: labels.title,
        message: existing ? labels.updateQuestion : labels.saveQuestion,
        detail: `${page.origin}\n${login.username}`,
        buttons: [labels.cancel, existing ? labels.update : labels.save], defaultId: 0, cancelId: 0, noLink: true,
      });
      return response === 1 && eligible() ? await this.queue(page.profile, () => {
        if (!eligible()) return { saved: false };
        return this.storePassword(page.profile, { id: existing?.id, origin: page.origin, ...login });
      }) : { saved: false };
    } finally { this.prompting.delete(owner.window); }
  }

  private assertTransferScope(owner: ServiceContext, context: Context) {
    const current = context();
    if (this.closed || owner.window.isDestroyed() || current.window !== owner.window || current.privateMode ||
        current.profileId !== owner.profileId || current.session !== owner.session) {
      throw new Error('The active profile changed. Start the password transfer again.');
    }
  }

  private async transferLocale(profile: string) {
    const value = await this.locale?.(profile).catch(() => 'en-US');
    return value === 'tr' || value === 'sv' ? value : 'en-US';
  }

  private vaultVersion(rows: RecordRow[]) {
    const version = createHash('sha256');
    for (const row of rows) {
      version.update(JSON.stringify([row.id, row.origin, row.metadata.byteLength, row.secret?.byteLength ?? 0]));
      version.update(row.metadata);
      if (row.secret) version.update(row.secret);
    }
    return version.digest('hex');
  }

  private async previewCsv(owner: ServiceContext, context: Context) {
    if (this.transferring.has(owner.window)) throw new Error('Finish the current password transfer first.');
    this.transferring.add(owner.window);
    this.importTickets.delete(owner.window);
    const profile = owner.profileId;
    try {
      await this.requireStorage();
      const labels = csvText[await this.transferLocale(profile)];
      this.assertTransferScope(owner, context);
      const result = await dialog.showOpenDialog(owner.window, {
        title: labels.importTitle, filters: [{ name: labels.fileType, extensions: ['csv'] }], properties: ['openFile'],
      });
      const [filename] = result.filePaths;
      if (result.canceled || !filename) return null;
      this.assertTransferScope(owner, context);
      if (path.extname(filename).toLowerCase() !== '.csv') throw new Error('Choose a password CSV file.');
      const parsed = await readPasswordCsv(filename);
      return await this.queue(profile, async () => {
        this.assertTransferScope(owner, context);
        const existingRows = this.rows(profile, 'password');
        const existing = new Map<string, RecordRow>();
        for (const row of existingRows) existing.set(JSON.stringify([row.origin, await this.decode(row.metadata)]), row);
        const incoming = new Map<string, { origin: string; username: string; passwords: Set<string> }>();
        let invalid = parsed.invalid;
        let duplicate = 0;
        let added = 0;
        for (const row of parsed.entries) {
          try {
            // Imported legacy entries remain portable. Page suggestions and fills still require HTTPS.
            const origin = siteOrigin(row.url, true, true);
            const { username, password } = loginOf(row, true);
            const key = JSON.stringify([origin, username]);
            const group = incoming.get(key) ?? { origin, username, passwords: new Set<string>() };
            if (group.passwords.has(password)) ++duplicate;
            group.passwords.add(password);
            incoming.set(key, group);
          } catch { ++invalid; }
        }
        const entries: PreparedImport[] = [];
        const conflicts: { id: string; site: string; username: string }[] = [];
        for (const [key, { origin, username, passwords }] of incoming) {
          // Conflicting versions in one source file have no stable user-selected winner.
          if (passwords.size !== 1) { invalid += passwords.size; continue; }
          const [password] = passwords;
          const prior = existing.get(key);
          if (prior?.secret && await this.decode(prior.secret) === password) { ++duplicate; continue; }
          if (prior) conflicts.push({ id: prior.id, site: origin, username });
          else ++added;
          if (existingRows.length + added > maxRecords) throw new Error('The CSV exceeds the available password capacity in this profile.');
          entries.push({ id: prior?.id ?? randomUUID(), origin, replace: Boolean(prior),
            metadata: await this.encode(username), secret: await this.encode(password) });
        }
        this.assertTransferScope(owner, context);
        const token = randomUUID();
        this.importTickets.set(owner.window, { token, profile, vaultVersion: this.vaultVersion(existingRows),
          expiresAt: Date.now() + importLifetime, entries, duplicate, invalid });
        return { token, added, duplicate, invalid, conflicts };
      });
    } finally { this.transferring.delete(owner.window); }
  }

  private applyCsv(owner: ServiceContext, input: Record<string, unknown>, context: Context) {
    this.assertTransferScope(owner, context);
    const ticket = this.importTickets.get(owner.window);
    if (!ticket || ticket.token !== input.token || ticket.profile !== owner.profileId || Date.now() > ticket.expiresAt) {
      throw new Error('The password preview expired. Import the CSV again.');
    }
    if (!Array.isArray(input.replaceIds) || input.replaceIds.length > maxRecords) throw new Error('Invalid password replacements.');
    const replace = new Set(input.replaceIds.map(idValue));
    for (const id of replace) {
      if (!ticket.entries.some(entry => entry.replace && entry.id === id)) throw new Error('Invalid password replacements.');
    }
    this.importTickets.delete(owner.window);
    return this.queue(owner.profileId, () => {
      this.assertTransferScope(owner, context);
      if (Date.now() > ticket.expiresAt) throw new Error('The password preview expired. Import the CSV again.');
      if (this.vaultVersion(this.rows(owner.profileId, 'password')) !== ticket.vaultVersion) {
        throw new Error('Saved passwords changed. Preview the CSV again.');
      }
      let imported = 0;
      let replaced = 0;
      let skipped = ticket.invalid + ticket.duplicate;
      const db = this.db;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const entry of ticket.entries) {
          if (entry.replace && !replace.has(entry.id)) { ++skipped; continue; }
          this.put(owner.profileId, 'password', entry.id, entry.origin, entry.metadata, entry.secret);
          if (entry.replace) ++replaced;
          else ++imported;
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      if (imported || replaced) this.changed(owner.profileId);
      return { imported, replaced, skipped };
    });
  }

  private async exportCsv(owner: ServiceContext, context: Context) {
    if (this.transferring.has(owner.window)) throw new Error('Finish the current password transfer first.');
    this.transferring.add(owner.window);
    try {
      await this.requireStorage();
      if (!this.authorizeExport) throw new Error('Windows identity verification is unavailable.');
      const language = await this.transferLocale(owner.profileId);
      const labels = csvText[language];
      this.assertTransferScope(owner, context);
      const warning = await dialog.showMessageBox(owner.window, {
        type: 'warning', title: labels.exportTitle, message: labels.warning, detail: labels.detail,
        buttons: [labels.cancel, labels.export], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (warning.response !== 1) return null;
      this.assertTransferScope(owner, context);
      const destination = await dialog.showSaveDialog(owner.window, {
        title: labels.exportTitle, defaultPath: path.join(app.getPath('documents'), 'sapifortis-passwords.csv'),
        filters: [{ name: labels.fileType, extensions: ['csv'] }],
      });
      if (destination.canceled || !destination.filePath) return null;
      this.assertTransferScope(owner, context);
      const filename = destination.filePath;
      if (!path.isAbsolute(filename) || path.extname(filename).toLowerCase() !== '.csv' || path.basename(filename).includes(':')) {
        throw new Error('Choose a CSV file name.');
      }
      const authorized = await this.authorizeExport(owner, language).catch(() => {
        throw new Error('Windows identity verification is unavailable. Check your Windows sign-in options and try again.');
      });
      if (!authorized) return null;
      return await this.queue(owner.profileId, async () => {
        this.assertTransferScope(owner, context);
        const entries: PasswordCsvRow[] = [];
        for (const row of this.rows(owner.profileId, 'password')) {
          if (!row.secret) throw new Error('A saved record could not be opened.');
          entries.push({ url: row.origin, username: await this.decode(row.metadata), password: await this.decode(row.secret) });
        }
        this.assertTransferScope(owner, context);
        if (entries.length) await writePasswordCsv(filename, entries);
        return { exported: entries.length };
      });
    } finally { this.transferring.delete(owner.window); }
  }

  async handle(owner: ServiceContext, action: string, input: Record<string, unknown>, context: Context) {
    const profile = owner.profileId;
    if (owner.privateMode) {
      if (action === 'list') return { available: false, settings: defaults, passwords: [], addresses: [], exclusions: [] };
      if (action === 'suggestions') return emptySuggestions;
      throw new Error('Open a regular window to use autofill.');
    }
    switch (action) {
      case 'health': {
        const values: string[] = [];
        const rows=this.rows(profile,'password');
        for (const row of rows) {
          if (row.secret) values.push(await this.decode(row.secret));
        }
        if (context().profileId !== profile || owner.window.isDestroyed()) throw Error('Profile changed');
        return {...health(values),insecure:rows.filter(row=>row.origin.startsWith('http:')).length};
      }
      case 'suggestions': return this.suggestions(owner, context);
      case 'fill': return this.fill(owner, input, context);
      case 'capture': return this.capture(owner, input, context);
      case 'importCsvPreview': return this.previewCsv(owner, context);
      case 'importCsvApply': return this.applyCsv(owner, input, context);
      case 'exportCsv': return this.exportCsv(owner, context);
      case 'list': {
        const available = await this.isAvailable();
        const [passwords, addresses] = available ? await Promise.all([this.passwords(profile), this.addresses(profile)]) : [[], []];
        return { available, settings: this.settings(profile), exclusions: this.exclusions(profile), passwords, addresses };
      }
      case 'settings': {
        const settings = this.settings(profile);
        for (const key of ['offerSave', 'fillPasswords', 'fillAddresses'] as const) {
          const value = input[key];
          if (value !== undefined && typeof value !== 'boolean') throw new Error('Invalid autofill setting.');
          if (typeof value === 'boolean') settings[key] = value;
        }
        this.data.saveSetting(profile, settingKey, settings);
        return this.changed(profile);
      }
      case 'addExclusion':
      case 'removeExclusion': {
        const origin = siteOrigin(input.origin);
        const sites = this.exclusions(profile).filter(site => site !== origin);
        if (action === 'addExclusion') sites.push(origin);
        if (sites.length > maxExclusions) throw new Error('The autofill exceptions limit was reached.');
        this.data.saveSetting(profile, exclusionKey, sites);
        return this.changed(profile);
      }
      case 'savePassword': return this.queue(profile, () => this.storePassword(profile, input));
      case 'saveAddress': return this.queue(profile, () => this.storeAddress(profile, input));
      case 'removePassword':
      case 'removeAddress': return this.queue(profile, () => {
        this.db.prepare('DELETE FROM autofill WHERE profile=? AND id=? AND kind=?')
          .run(profile, idValue(input.id), action === 'removePassword' ? 'password' : 'address');
        return this.changed(profile);
      });
      default: throw new Error('Unsupported autofill action.');
    }
  }

  dispose() {
    this.closed = true;
    this.importTickets = new WeakMap();
    this.database?.close();
  }
}
