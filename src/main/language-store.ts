import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import inventory from '../../assets/languages/inventory.json';
import {
  coreDisplayLocales, isOptionalDisplayLocale, localeResourceSchema, optionalDisplayLocales,
  type DisplayLocale, type LanguagePackStatus, type LanguageSnapshot, type LocaleDictionary, type OptionalDisplayLocale,
} from '../shared/language-packs';
import { readBoundedFile, regularFile } from './asset-transfer';

const maxPackBytes = 256 * 1024;
const maxEnvelopeBytes = Math.ceil(maxPackBytes / 3) * 4 + 1_024;
const maxKeys = 2_048;
const digestPattern = /^[a-f0-9]{64}$/;
const decoder = new TextDecoder('utf-8', { fatal: true });
type PackSource = 'bundled' | 'managed';
declare const __SAPIFORTIS_LANGUAGE_PUBLIC_KEY__: string;

export function embeddedLanguagePublicKey(): KeyObject | undefined {
  const encoded = typeof __SAPIFORTIS_LANGUAGE_PUBLIC_KEY__ === 'string' ? __SAPIFORTIS_LANGUAGE_PUBLIC_KEY__ : '';
  return encoded ? createPublicKey({ key: Buffer.from(encoded, 'base64'), type: 'spki', format: 'der' }) : undefined;
}

export interface LanguagePackManifest {
  schema: number;
  productVersion: string;
  locale: OptionalDisplayLocale;
  revision: number;
  bytes: number;
  sha256: string;
}

interface ActivePack {
  source: PackSource;
  pack: LocaleDictionary;
  revision: number;
  bytes: number;
}

function parseObject(raw: Buffer): Record<string, unknown> {
  const value: unknown = JSON.parse(decoder.decode(raw));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid language pack format.');
  return value as Record<string, unknown>;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function dictionary(payload: Buffer, expected: OptionalDisplayLocale): LocaleDictionary {
  const value = parseObject(payload);
  if (value.schema !== localeResourceSchema || value.locale !== expected || !value.strings ||
      typeof value.strings !== 'object' || Array.isArray(value.strings)) {
    throw new Error('The language dictionary is incompatible.');
  }
  const entries = Object.entries(value.strings);
  if (!entries.length || entries.length > maxKeys) throw new Error('The language dictionary size is unsupported.');
  const strings: Record<string, string> = Object.create(null);
  for (const [key, translated] of entries) {
    if (!key || key.length > 360 || typeof translated !== 'string' || !translated || translated.length > 1_024 ||
        /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(key) || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(translated) ||
        ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('The language dictionary contains an invalid string.');
    strings[key] = translated;
  }
  return { schema: localeResourceSchema, locale: expected, strings };
}

export function languageManifestBytes(manifest: LanguagePackManifest): Buffer {
  const { schema, productVersion, locale, revision, bytes, sha256: digest } = manifest;
  return Buffer.from(JSON.stringify(['sapifortis-language-pack', schema, productVersion, locale, revision, bytes, digest]), 'utf8');
}

function decodeBase64(input: unknown, maximum: number): Buffer {
  if (typeof input !== 'string' || input.length > Math.ceil(maximum / 3) * 4) throw new Error('Invalid language pack encoding.');
  const bytes = Buffer.from(input, 'base64');
  if (!bytes.length || bytes.length > maximum || bytes.toString('base64') !== input) throw new Error('Invalid language pack encoding.');
  return bytes;
}

export function signedPack(raw: Buffer, key: KeyObject): { manifest: LanguagePackManifest; active: ActivePack } {
  const { manifest: header, payload: payloadText, signature: signatureText } = parseObject(raw);
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('Invalid language pack manifest.');
  const { schema, productVersion, locale, revision, bytes, sha256: digest } = header as Partial<LanguagePackManifest>;
  if (schema !== localeResourceSchema || productVersion !== inventory.productVersion || !isOptionalDisplayLocale(locale) ||
      typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 || revision > 1_000_000_000 ||
      typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxPackBytes ||
      typeof digest !== 'string' || !digestPattern.test(digest)) throw new Error('The language pack manifest is incompatible.');
  const manifest = { schema, productVersion, locale, revision, bytes, sha256: digest };
  const payload = decodeBase64(payloadText, maxPackBytes);
  const signature = decodeBase64(signatureText, 64);
  if (signature.length !== 64 || !verifySignature(null, languageManifestBytes(manifest), key, signature)) {
    throw new Error('The language pack signature is invalid.');
  }
  if (payload.length !== bytes || sha256(payload) !== digest) throw new Error('The language pack digest is invalid.');
  return { manifest, active: { source: 'managed', pack: dictionary(payload, locale), revision, bytes } };
}

export class LanguageStore {
  readonly #key?: KeyObject;
  readonly #packs = new Map<OptionalDisplayLocale, ActivePack>();
  readonly #errors = new Map<OptionalDisplayLocale, string>();
  #initializing?: Promise<void>;
  #writing = false;

  constructor(readonly directory: string, readonly bundledDirectory: string | undefined, trustedKey?: string | KeyObject) {
    if (trustedKey) {
      const key = typeof trustedKey === 'string' ? createPublicKey(trustedKey) : trustedKey;
      if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') throw new Error('Language pack trust requires an Ed25519 public key.');
      this.#key = key;
    }
  }

  initialize(): Promise<void> {
    this.#initializing ??= this.#loadAll();
    return this.#initializing;
  }

  async #loadAll(): Promise<void> {
    for (const locale of optionalDisplayLocales) {
      await this.#load(locale).catch(error => {
        this.#errors.set(locale, error instanceof Error ? error.message : 'The language pack could not be read.');
      });
    }
  }

  cachedSnapshot(locale?: DisplayLocale): LanguageSnapshot {
    const packs: LanguagePackStatus[] = coreDisplayLocales.map(id => ({ id, source: 'core', verified: true }));
    for (const id of optionalDisplayLocales) {
      const active = this.#packs.get(id);
      const error = this.#errors.get(id);
      packs.push(active ? { id, source: active.source, verified: true, revision: active.revision, bytes: active.bytes,
        translatedKeys: Object.keys(active.pack.strings).length, error }
        : { id, source: 'unavailable', verified: false, error });
    }
    return {
      packs, strings: isOptionalDisplayLocale(locale) ? this.dictionary(locale) : undefined,
      trustAvailable: Boolean(this.#key),
    };
  }

  async snapshot(locale?: DisplayLocale): Promise<LanguageSnapshot> {
    await this.initialize();
    return this.cachedSnapshot(locale);
  }

  dictionary(locale: DisplayLocale): Record<string, string> | undefined {
    const active = isOptionalDisplayLocale(locale) ? this.#packs.get(locale) : undefined;
    return active?.pack.strings;
  }

  async installFile(file: string): Promise<OptionalDisplayLocale> {
    if (!this.#key) throw new Error('No trusted language pack distributor is configured.');
    const key = this.#key;
    return this.#exclusive(async () => {
      await this.initialize();
      const raw = await readBoundedFile(file, maxEnvelopeBytes);
      const { manifest, active } = signedPack(raw, key);
      const db = await this.#database(true);
      if (!db) throw new Error('Language storage is inaccessible.');
      try {
        const result = db.prepare(`
          INSERT INTO packs (locale, revision, sha256, envelope) VALUES (?, ?, ?, ?)
          ON CONFLICT (locale) DO UPDATE SET revision = excluded.revision, sha256 = excluded.sha256, envelope = excluded.envelope
          WHERE excluded.revision > packs.revision OR (excluded.revision = packs.revision AND excluded.sha256 = packs.sha256)
        `).run(manifest.locale, manifest.revision, manifest.sha256, raw);
        if (!result.changes) throw new Error('This language pack would roll back or replace a verified revision.');
      } finally { db.close(); }
      this.#packs.set(manifest.locale, active);
      this.#errors.delete(manifest.locale);
      return manifest.locale;
    });
  }

  async verify(id: OptionalDisplayLocale): Promise<void> {
    await this.#exclusive(async () => {
      if (!isOptionalDisplayLocale(id)) throw new Error('Unknown language pack.');
      await this.initialize();
      await this.#load(id);
      const error = this.#errors.get(id);
      if (error || !this.#packs.has(id)) throw new Error(error ?? 'The language pack is unavailable.');
    });
  }

  async remove(id: OptionalDisplayLocale): Promise<void> {
    await this.#exclusive(async () => {
      if (!isOptionalDisplayLocale(id)) throw new Error('Unknown language pack.');
      await this.initialize();
      const db = await this.#database(false);
      try {
        const result = db?.prepare('UPDATE packs SET envelope = NULL WHERE locale = ? AND envelope IS NOT NULL').run(id);
        if (!result?.changes) throw new Error('This language pack is not installed as a removable pack.');
      } finally { db?.close(); }
      // The signed revision watermark survives removal to prevent later downgrade.
      await this.#load(id);
    });
  }

  async #exclusive<Result>(operation: () => Promise<Result>): Promise<Result> {
    if (this.#writing) throw new Error('Another language operation is active.');
    this.#writing = true;
    try { return await operation(); }
    finally { this.#writing = false; }
  }

  async #database(create: boolean): Promise<DatabaseSync | undefined> {
    if (create) await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const folder = await lstat(this.directory).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    });
    if (!folder) return undefined;
    if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error('Unexpected language storage directory.');
    const path = join(this.directory, 'languages.sqlite');
    const existing = await regularFile(path);
    if (!create && !existing) return undefined;
    const db = new DatabaseSync(path);
    try {
      db.exec('PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS packs (locale TEXT PRIMARY KEY, revision INTEGER NOT NULL, sha256 TEXT NOT NULL, envelope BLOB) STRICT;');
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  async #load(locale: OptionalDisplayLocale): Promise<void> {
    this.#packs.delete(locale);
    this.#errors.delete(locale);
    const db = this.#key ? await this.#database(false) : undefined;
    try {
      const row = db?.prepare('SELECT revision, sha256, envelope FROM packs WHERE locale = ? AND length(envelope) <= ?').get(locale, maxEnvelopeBytes);
      if (row?.envelope instanceof Uint8Array && this.#key) {
        try {
          const { active, manifest } = signedPack(Buffer.from(row.envelope), this.#key);
          if (manifest.locale !== locale || manifest.revision !== row.revision || manifest.sha256 !== row.sha256) {
            throw new Error('The language pack does not match its recorded revision.');
          }
          this.#packs.set(locale, active);
          return;
        } catch (error) { this.#errors.set(locale, error instanceof Error ? error.message : 'The managed language pack is invalid.'); }
      }
    } finally { db?.close(); }
    if (!this.bundledDirectory) return;
    const path = join(this.bundledDirectory, `${locale}.json`);
    if (!await regularFile(path)) return;
    const expected = inventory.packs[locale];
    const payload = await readBoundedFile(path, maxPackBytes);
    if (payload.length !== expected.bytes || sha256(payload) !== expected.sha256) {
      this.#errors.set(locale, 'The bundled language pack failed verification.');
      return;
    }
    this.#packs.set(locale, { source: 'bundled', pack: dictionary(payload, locale), revision: inventory.revision, bytes: payload.length });
  }
}
