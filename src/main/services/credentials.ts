import type { PasswordConsent } from '../windows-consent';
import { showCredentialPopup, type PopupHost } from './credential-popup';
import { health } from '../platform/security-policy';
import { appDialogs } from '../platform/app-dialog';
import { app, clipboard, ClipboardItem, dialog, safeStorage, type BaseWindow, type WebFrameMain } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { credentialForm, type AddressFields } from './credential-form.js';
import type { BrowserDataStore } from './data-store.js';
import { hash, journal, type LocalView } from './sync-local';
import type { SyncRow } from '../../shared/cloud-sync';
import { isDeepStrictEqual } from 'node:util';
import type { ServiceContext } from './downloads.js';
import { maxPasswordRows, readPasswordCsv, writePasswordCsv, type PasswordCsvRow } from './password-csv.js';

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
type FormProbe = { documentId: number; login: boolean; hasPassword: boolean; address: boolean };
type PreparedImport = { id: string; origin: string; metadata: Buffer; secret: Buffer; replace: boolean };
type ImportTicket = { token: string; profile: string; vaultVersion: string; expiresAt: number; entries: PreparedImport[];
  duplicate: number; invalid: number };
const defaults: Settings = { offerSave: true, fillPasswords: true, fillAddresses: true };
const emptySuggestions = { origin: null, pageToken: null, canCapture: false, passwords: [], addresses: [] };
const settingKey = 'credential-settings';
const exclusionKey = 'credential-exclusions';
const formWorld = 1012;
const maxAddresses = 500;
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
  return !!right && left.profile === right.profile && left.frame === right.frame &&
    left.contents === right.contents && left.href === right.href;
}

export class CredentialService {
  private database?: DatabaseSync;
  private closed = false;
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly selections = new WeakMap<BaseWindow, Selection>();
  private readonly selectionRequests = new WeakMap<BaseWindow, object>();
  private readonly accounts = new WeakMap<Page['contents'], { origin: string; username: string; until: number }>();
  private readonly observers = new Set<() => void>();
  private readonly prompting = new WeakSet<BaseWindow>();
  private importTickets = new WeakMap<BaseWindow, ImportTicket>();
  private readonly transferring = new WeakSet<BaseWindow>();

  constructor(private readonly dataRoot: string, private readonly data: BrowserDataStore,
    private readonly notify: (profile: string, event: string, value: unknown) => void,
    private readonly locale?: (profile: string) => Promise<string>,
    private readonly authorizePassword?: PasswordConsent) {}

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
    return Promise.all(this.rows(profile, 'password', origin)
      .filter(row => !origin || row.secret?.byteLength)
      .map(async ({ id, origin, metadata, secret }) => ({
        id, origin, username: await this.decode(metadata), ...(!secret?.byteLength ? { missing: true } : {}),
      })));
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
    if (Number(this.db.prepare('SELECT count(*) AS count FROM autofill WHERE profile=? AND kind=?').get(profile, kind)?.count) >= (kind === 'password' ? maxPasswordRows : maxAddresses)) {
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

  private account(page: Page) {
    const step = this.accounts.get(page.contents);
    return step && step.origin === page.origin && step.until > Date.now() ? step.username : '';
  }

  watch(contents: Page['contents'], context: Context, hint: (value: string) => void, host?: PopupHost) {
    let serial = 0;
    let close: (() => void) | undefined;
    const dismiss = () => { ++serial; close?.(); close = undefined; };
    contents.on('did-start-navigation', dismiss);
    contents.on('destroyed', dismiss);
    contents.on('zoom-changed', dismiss);
    const channel = 'sapifortis:credential-event';
    const refresh = () => {
      if (this.closed || contents.isDestroyed()) return;
      const owner = context();
      try {
        const origin = siteOrigin(contents.getURL(), true);
        const enabled = !owner.privateMode && owner.session === contents.session &&
          this.settings(owner.profileId).offerSave && !this.exclusions(owner.profileId).includes(origin);
        if (!enabled) this.accounts.delete(contents);
        contents.send(channel, enabled);
      } catch { /* Internal pages have no observer. */ }
    };
    this.observers.add(refresh);
    contents.once('destroyed', () => this.observers.delete(refresh));
    contents.on('dom-ready', refresh);
    contents.on('did-finish-load', refresh);
    contents.on('did-navigate', (_, url) => {
      hint('');
      if (this.accounts.get(contents)?.origin !== new URL(url).origin) this.accounts.delete(contents);
    });
    contents.ipc.on(channel, (event, action, data) => {
      if (this.closed || event.senderFrame !== contents.mainFrame) return;
      dismiss();
      if (!data) return;
      const owner = context();
      const page = pageOf(owner);
      if (!page || page.contents !== contents) return;
      if (this.exclusions(page.profile).includes(page.origin)) { hint(''); return; }
      const settings = this.settings(page.profile);
      if (action === 'hint') {
        const save = data.ready && settings.offerSave;
        const fill = data.login && settings.fillPasswords && this.db.prepare(
          "SELECT 1 FROM autofill WHERE profile=? AND kind='password' AND origin=? LIMIT 1").get(page.profile, page.origin) ||
          data.address && settings.fillAddresses && this.db.prepare(
            "SELECT 1 FROM autofill WHERE profile=? AND kind='address' LIMIT 1").get(page.profile);
        hint(save ? 'save' : fill ? 'fill' : '');
        const login = Boolean(data.login && settings.fillPasswords);
        const address = Boolean(data.address && settings.fillAddresses);
        if (!host || !host.bounds() || save || !(login || address) || !(fill || data.explicit) ||
            !data.field || ![data.field.x, data.field.y, data.field.width, data.field.height].every(Number.isFinite)) return;
        const request = serial;
        const valid = () => request === serial && !this.closed && samePage(page, pageOf(context())) && host.bounds();
        void Promise.all([this.suggestions(owner, context), this.transferLocale(page.profile)]).then(([options, lang]) => {
          const bounds = valid();
          if (!bounds || !options.pageToken || this.selections.get(owner.window)?.documentId !== data.documentId) return;
          const labels = {
            tr: ['Parolalar\u0131 y\u00f6net', 'Form bilgilerini y\u00f6net', 'Kay\u0131tl\u0131 hesap', 'Bu site i\u00e7in kay\u0131t yok'],
            sv: ['Hantera l\u00f6senord', 'Hantera formul\u00e4ruppgifter', 'Sparat konto', 'Inga sparade uppgifter'],
            'en-US': ['Manage passwords', 'Manage form information', 'Saved login', 'No saved entries'],
          }[lang];
          const rows = [
            ...(login ? options.passwords.map(p => ({ id: p.id, type: 'password', title: p.username || labels[2],
              detail: '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022' })) : []),
            ...(address ? options.addresses.map(a => ({ id: a.id, type: 'address', title: a.name,
              detail: a.email || a.telephone || a.addressLevel2 })) : []),
          ];
          if (!rows.length && !data.explicit) return;
          close = showCredentialPopup(owner.window, contents, bounds, data.field,
            rows.length ? new URL(page.origin).host : labels[3], rows.map(({title, detail}) => ({title, detail})),
            labels[login ? 0 : 1], index => {
              if (!valid()) return;
              const row = rows[index];
              if (!row) { host.manage(login); return; }
              contents.focus();
              void this.fill(owner, { pageToken: options.pageToken, type: row.type, id: row.id }, context).catch(() => hint('fill'));
            });
        }).catch(() => undefined);

      }
      if (action !== 'commit' || !settings.offerSave || typeof data.username !== 'string' || typeof data.password !== 'string') return;
      if (!data.password) {
        if (data.username && data.username.length <= 320) this.accounts.set(contents,
          { origin: page.origin, username: data.username, until: Date.now() + 180_000 });
        return;
      }
      // A submit can redirect immediately. Pin the offer to the submitting origin and tab.
      const eligible = () => {
        const active = context();
        return !this.closed && !owner.window.isDestroyed() && owner.window.isFocused() &&
          !active.privateMode && active.profileId === page.profile && active.activeContents === contents &&
          active.session === owner.session && this.settings(page.profile).offerSave && !this.exclusions(page.profile).includes(page.origin);
      };
      void this.confirmLogin(owner, page, data as Login, eligible, true).catch(() => undefined);
    });
    return dismiss;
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
    const previousAccount = form.hasPassword && this.account(page);
    if (previousAccount) passwords.sort((a, b) =>
      Number(b.username === previousAccount) - Number(a.username === previousAccount));
    const token = randomUUID();
    this.selections.set(window, { ...page, documentId: form.documentId, token, expiresAt: Date.now() + 120_000 });
    return { origin: page.origin, pageToken: token, canCapture: settings.offerSave && form.hasPassword && !excluded, passwords, addresses };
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
      const probe = await this.runPage<FormProbe>(page, { mode: 'probe', ...binding });
      if (!probe || !enabled()) {
        throw new Error('The page changed. Open autofill again.');
      }
      const command = type === 'password' && current.secret ?
        { mode: 'password' as const, ...binding, login: { username: await this.decode(current.metadata), password: probe.hasPassword ? await this.decode(current.secret) : '' } } :
        { mode: 'address' as const, ...binding, address: addressOf(JSON.parse(await this.decode(current.metadata))) };
      if (!enabled()) throw new Error('Autofill is unavailable for this page.');
      const result = await this.runPage<{ filled: number }>(page, command);
      if (!result) throw new Error('The page changed. Open autofill again.');
      if (result.filled && command.mode === 'password' && !probe.hasPassword && this.settings(page.profile).offerSave) {
        this.accounts.set(page.contents, { origin: page.origin, username: command.login.username, until: Date.now() + 180_000 });
      }
      return result;
    });
  }

  private async capture(owner: ServiceContext, input: Record<string, unknown>, context: Context) {
    const page = this.selection(owner, input, context);
    const eligible = () => this.settings(page.profile).offerSave && !this.exclusions(page.profile).includes(page.origin) &&
      samePage(page, pageOf(context()));
    if (this.prompting.has(owner.window) || !eligible()) return { saved: false };
    const raw = await this.runPage<Login>(page, { mode: 'capture', href: page.href, documentId: page.documentId });
    return raw ? this.confirmLogin(owner, page, raw, eligible, false) : { saved: false };
  }

  private async confirmLogin(owner: ServiceContext, page: Page, raw: Login, eligible: () => boolean, automatic: boolean) {
    if (this.prompting.has(owner.window) || !eligible()) return { saved: false };
    this.prompting.add(owner.window);
    try {
      const login = loginOf({ username: raw.username || this.account(page), password: raw.password });
      await this.requireStorage();
      if (!eligible()) return { saved: false };
      const existing = (await this.passwords(page.profile, page.origin)).find(account => account.username === login.username);
      if (automatic && existing) {
        const prior = this.row(page.profile, 'password', existing.id);
        if (prior?.secret && await this.decode(prior.secret) === login.password) return { saved: false };
      }
      const language = await this.locale?.(page.profile).catch(() => 'en-US');
      const labels = language === 'tr' || language === 'sv' ? promptText[language] : promptText['en-US'];
      if (!eligible()) return { saved: false };
      const { response } = await appDialogs.showMessageBox(owner.window, {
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

  syncJournal(profile: string) { return journal(this.db, profile); }

  async syncView(profile: string, collection: 'passwords' | 'addresses'): Promise<LocalView> {
    await this.requireStorage();
    const kind = collection === 'passwords' ? 'password' : 'address';
    const current = this.rows(profile, kind);
    const version = this.vaultVersion(current);
    const rows: SyncRow[] = [];
    const local = new Map<string, {id: string; value?: SyncRow['value']}>();
    for (const row of current) {
      const metadata = await this.decode(row.metadata);
      const id = kind === 'password' ? hash(JSON.stringify([row.origin, metadata])) : row.id;
      if (local.has(id)) throw Error('conflict');
      const value = kind === 'address' ? {...addressOf(JSON.parse(metadata))} : row.secret?.byteLength
        ? {origin:row.origin, username:metadata, password:await this.decode(row.secret)} : undefined;
      local.set(id, {id:row.id, value});
      if (value) rows.push({id, value});
    }
    return { rows, commit: async (incoming, point, guard) => this.queue(profile, async () => {
      guard();
      const apply: { id:string; origin:string; metadata:Buffer; secret:Buffer|null }[] = [];
      const retained = new Set<string>();
      for (const {id, value} of incoming) {
        if (retained.has(id)) throw Error('invalid');
        retained.add(id);
        const old = local.get(id);
        if (old && isDeepStrictEqual(old.value, value)) continue;
        if (kind === 'password') {
          const origin = siteOrigin(value.origin, false, true);
          const login = loginOf(value, true);
          if (id !== hash(JSON.stringify([origin, login.username]))) throw Error('invalid');
          apply.push({ id:old?.id ?? randomUUID(), origin, metadata:await this.encode(login.username),
            secret:await this.encode(login.password) });
        } else {
          apply.push({ id:idValue(id), origin:'', metadata:await this.encode(JSON.stringify(addressOf(value))), secret:null });
        }
      }
      const remove = [...local].filter(([id,item]) => item.value && !retained.has(id));
      if (current.length - remove.length + incoming.filter(item => !local.has(item.id)).length >
        (kind === 'password' ? maxPasswordRows : maxAddresses)) throw Error('quota');
      guard();
      const db = this.db;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (version !== this.vaultVersion(this.rows(profile, kind))) throw Error('changed');
        for (const [,item] of remove) db.prepare('DELETE FROM autofill WHERE profile=? AND kind=? AND id=?').run(profile,kind,item.id);
        for (const item of apply) {
          if (db.prepare('SELECT 1 FROM autofill WHERE profile=? AND id=? AND kind<>?').get(profile,item.id,kind)) throw Error('conflict');
          this.put(profile,kind,item.id,item.origin,item.metadata,item.secret);
        }
        if (point) this.syncJournal(profile).save(point);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      if (apply.length || remove.length) this.changed(profile);
    }) };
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
          if (existingRows.length + added > maxPasswordRows) throw new Error('The CSV exceeds the available password capacity in this profile.');
          const metadata = await this.encode(username);
          const secret = await this.encode(password);
          if (!secret.length || await this.decode(secret) !== password || await this.decode(metadata) !== username) {
            throw new Error('Password import verification failed.');
          }
          entries.push({ id: prior?.id ?? randomUUID(), origin, replace: Boolean(prior), metadata, secret });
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
    if (!Array.isArray(input.replaceIds) || input.replaceIds.length > maxPasswordRows) throw new Error('Invalid password replacements.');
    const replace = new Set(input.replaceIds.map(idValue));
    const allowed = new Set(ticket.entries.filter(entry => entry.replace).map(entry => entry.id));
    for (const id of replace) {
      if (!allowed.has(id)) throw new Error('Invalid password replacements.');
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
          const saved = this.row(owner.profileId, 'password', entry.id);
          if (saved?.origin !== entry.origin || !saved.secret?.byteLength ||
              !entry.secret.equals(saved.secret) || !entry.metadata.equals(saved.metadata)) {
            throw new Error('Password import verification failed.');
          }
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

  private async accessPassword(owner: ServiceContext, action: 'reveal' | 'copy', input: Record<string, unknown>, context: Context) {
    this.assertTransferScope(owner, context);
    if (!this.authorizePassword || this.transferring.has(owner.window) || !owner.window.isFocused()) return null;
    const id = idValue(input.id);
    const entry = this.row(owner.profileId, 'password', id);
    if (!entry?.secret?.length) throw new Error('The saved password no longer exists.');
    const version = this.vaultVersion([entry]);
    const check = () => {
      this.assertTransferScope(owner, context);
      const current = this.row(owner.profileId, 'password', id);
      if (!current || this.vaultVersion([current]) !== version) throw new Error('The saved password changed.');
    };
    this.transferring.add(owner.window);
    try {
      await this.requireStorage();
      const language = await this.transferLocale(owner.profileId);
      check();
      let authorized: boolean;
      try {
        authorized = await this.authorizePassword(owner, language, action);
      } catch {
        return { verificationFailed: true };
      }
      if (authorized !== true) return null;
      check();
      const password = await this.decode(entry.secret);
      check();
      if (!password) throw new Error('A saved record could not be opened.');
      if (action === 'reveal') return { password };
      // Commit the Windows history/cloud exclusion alongside the text in one clipboard write.
      await clipboard.write([new ClipboardItem({
        'text/plain': password,
        'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"': new Blob(['1']),
      })]);
      return { copied: true };
    } finally { this.transferring.delete(owner.window); }
  }

  private async exportCsv(owner: ServiceContext, context: Context) {
    if (this.transferring.has(owner.window)) throw new Error('Finish the current password transfer first.');
    this.transferring.add(owner.window);
    try {
      await this.requireStorage();
      if (!this.authorizePassword) throw new Error('Windows identity verification is unavailable.');
      const language = await this.transferLocale(owner.profileId);
      const labels = csvText[language];
      this.assertTransferScope(owner, context);
      const warning = await appDialogs.showMessageBox(owner.window, {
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
      const authorized = await this.authorizePassword(owner, language, 'export').catch(() => {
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
      case 'reveal':
      case 'copy': return this.accessPassword(owner, action, input, context);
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
        for (const refresh of this.observers) refresh();
        return this.changed(profile);
      }
      case 'addExclusion':
      case 'removeExclusion': {
        const origin = siteOrigin(input.origin);
        const sites = this.exclusions(profile).filter(site => site !== origin);
        if (action === 'addExclusion') sites.push(origin);
        if (sites.length > maxExclusions) throw new Error('The autofill exceptions limit was reached.');
        this.data.saveSetting(profile, exclusionKey, sites);
        for (const refresh of this.observers) refresh();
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
    this.observers.clear();
    this.importTickets = new WeakMap();
    this.database?.close();
  }
}
