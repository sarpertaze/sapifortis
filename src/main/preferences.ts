import { defaultLayout, normalizeLayout } from '../shared/widgets';
import { defaultHomeLinks, homeLinks } from '../shared/home-links';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const coreLocales = ['en-US', 'sv', 'tr'] as const;
const optionalLocales = ['de', 'fr', 'es', 'pt-BR', 'ru', 'ar', 'zh-CN'] as const;
const allLocales = new Set<string>([...coreLocales, ...optionalLocales]);
const themes = new Set(['midnight', 'matrix', 'nordic', 'silicon', 'adaptive']);
const searchEngines = new Set(['google', 'duckduckgo', 'bing', 'brave']);

type LocaleInput = Record<string, unknown>;
type PackageRecord = { bytes: number; sha256: string };
type Catalog = { version: string; origin: string | null; packs: Record<string, PackageRecord> };

const defaults = {
  locale: null,
  theme: 'midnight',
  searchEngine: 'google',
  addressSuggestions: true,
  suggestBookmarks: true,
  suggestHistory: true,
  websiteLocale: 'en-US',
  spellcheck: ['en-US'],
  aiLanguage: 'auto',
  homeMode: 'terminal',
  minimalHome: false,
  sameTabSearch: true,
  wallpaper: true,
  wallpaperScene: 'cipher',
  wallpaperFit: 'cover',
  wallpaperBlur: 0,
  wallpaperBrightness: 100,
  wallpaperSaturation: 100,
  wallpaperX: 50,
  wallpaperY: 50,
  wallpaperSpeed: 100,
  wallpaperPaused: false,
  wallpaperOpacity: 24,
  motion: 'system',
  density: 'comfortable',
  shellZoom: 100,
  homeLayout: defaultLayout,
  homeLinks: defaultHomeLinks,
};

export type Preferences = Omit<typeof defaults, 'locale'> & { locale: string | null };

function record(value: unknown): LocaleInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as LocaleInput;
}

function strings(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) return undefined;
  return value.every(item => typeof item === 'string' && item.length <= 40) ? value as string[] : undefined;
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function cleanPrefs(values: LocaleInput): Partial<Preferences> {
  const result: Partial<Preferences> = {};
  const links = homeLinks(values.homeLinks);
  if (links) result.homeLinks = links;
  if (typeof values.locale === 'string' && allLocales.has(values.locale)) result.locale = values.locale;
  if (typeof values.theme === 'string' && themes.has(values.theme)) result.theme = values.theme;
  if (typeof values.searchEngine === 'string' && searchEngines.has(values.searchEngine)) result.searchEngine = values.searchEngine;
  if (typeof values.websiteLocale === 'string' && allLocales.has(values.websiteLocale)) result.websiteLocale = values.websiteLocale;
  const spellcheck = strings(values.spellcheck, 12);
  if (spellcheck?.every(lang => allLocales.has(lang))) result.spellcheck = spellcheck;
  if (typeof values.aiLanguage === 'string' && (values.aiLanguage === 'auto' || allLocales.has(values.aiLanguage))) result.aiLanguage = values.aiLanguage;
  if (values.homeMode === 'search' || values.homeMode === 'ai' || values.homeMode === 'local-ai' || values.homeMode === 'terminal') result.homeMode = values.homeMode;
  if (values.motion === 'system' || values.motion === 'full' || values.motion === 'off') result.motion = values.motion;
  if (values.density === 'comfortable' || values.density === 'compact') result.density = values.density;
  for (const key of ['minimalHome', 'sameTabSearch', 'wallpaper', 'addressSuggestions', 'suggestBookmarks', 'suggestHistory'] as const) {
    if (typeof values[key] === 'boolean') result[key] = values[key];
  }
  if (typeof values.wallpaperScene === 'string' && ['flow', 'cipher', 'molecules', 'space', 'image'].includes(values.wallpaperScene))
    result.wallpaperScene = values.wallpaperScene;
  if (typeof values.wallpaperPaused === 'boolean') result.wallpaperPaused = values.wallpaperPaused;
  if (values.wallpaperFit === 'cover' || values.wallpaperFit === 'contain' || values.wallpaperFit === 'center') result.wallpaperFit = values.wallpaperFit;
  if (inRange(values.wallpaperBrightness, 50, 150)) result.wallpaperBrightness = values.wallpaperBrightness;
  if (inRange(values.wallpaperSaturation, 0, 200)) result.wallpaperSaturation = values.wallpaperSaturation;
  if (inRange(values.wallpaperX, 0, 100)) result.wallpaperX = values.wallpaperX;
  if (inRange(values.wallpaperY, 0, 100)) result.wallpaperY = values.wallpaperY;
  if (values.wallpaperSpeed === 100 || values.wallpaperSpeed === 125 || values.wallpaperSpeed === 200)
    result.wallpaperSpeed = values.wallpaperSpeed;
  if (inRange(values.wallpaperBlur, 0, 16)) result.wallpaperBlur = values.wallpaperBlur;
  if (inRange(values.wallpaperOpacity, 0, 60)) result.wallpaperOpacity = values.wallpaperOpacity;
  if (inRange(values.shellZoom, 75, 150)) result.shellZoom = values.shellZoom;
  const layout = record(values.homeLayout);
  const order = strings(layout.order, 30);
  const hidden = strings(layout.hidden, 30);
  const wide = strings(layout.wide, 30);
  if (inRange(layout.columns, 1, 3) && (layout.align === 'start' || layout.align === 'center') && order && hidden && wide) {
    result.homeLayout = normalizeLayout(layout.columns, layout.align, order, hidden, wide, record(layout.feeds), strings(layout.collapsed, 30) ?? [],
      strings(layout.full, 30) ?? [], record(layout.heights), record(layout.watchlists));
  }
  return result;
}

function assertLocale(locale: unknown): asserts locale is string {
  if (typeof locale !== 'string' || !allLocales.has(locale)) throw new Error('Unknown display language');
}

async function optionalBytes(response: Response, max: number) {
  if (!response.ok || !response.body) throw new Error(`Language package request failed (${response.status})`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) throw new Error('Language package exceeded its pinned size');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks, total);
}

async function bundledBytes(filename: string, expected: number) {
  const file = await open(filename, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== expected) throw new Error('Bundled language package failed size verification');
    const bytes = Buffer.alloc(expected);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) throw new Error('Bundled language package changed while reading');
      offset += bytesRead;
    }
    if ((await file.stat()).size !== expected) throw new Error('Bundled language package changed while reading');
    return bytes;
  } finally {
    await file.close();
  }
}

export function createPreferences(dataRoot: string, assetRoot: string, catalog: Catalog, bundledPacksRoot?: string) {
  const cache = new Map<string, Preferences>();
  const pending = new Map<string, Promise<Preferences>>();
  const source = bundledPacksRoot ? 'bundled' : catalog.origin ? 'https' : null;
  const packsRoot = path.join(dataRoot, 'Languages');
  const packFile = (locale: string) => path.join(packsRoot, `${locale}.json`);
  const profileFile = (profile: string) => path.join(dataRoot, 'Preferences', `${createHash('sha256').update(profile).digest('hex')}.json`);

  function verifyPack(locale: string, bytes: Buffer): Record<string, unknown> {
    const expected = catalog.packs[locale];
    if (!expected || bytes.length !== expected.bytes || createHash('sha256').update(bytes).digest('hex') !== expected.sha256) {
      throw new Error('Language package failed SHA-256 verification');
    }
    const pack = record(JSON.parse(bytes.toString('utf8')));
    if (pack.locale !== locale || !Number.isInteger(pack.schema) || !Object.keys(record(pack.strings)).length) {
      throw new Error('Invalid language package metadata');
    }
    return record(pack.strings);
  }

  async function installed(locale: string) {
    try {
      return verifyPack(locale, await readFile(packFile(locale)));
    } catch {
      return null;
    }
  }

  async function read(profile: string): Promise<Preferences> {
    const prior = cache.get(profile);
    if (prior) return prior;
    let saved: Partial<Preferences> = {};
    try {
      saved = cleanPrefs(record(JSON.parse(await readFile(profileFile(profile), 'utf8'))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const value = { ...defaults, ...saved };
    if (value.locale && !coreLocales.includes(value.locale as typeof coreLocales[number]) && !(await installed(value.locale))) value.locale = 'en-US';
    cache.set(profile, value);
    return value;
  }

  function update(profile: string, input: unknown, privateMode: boolean, guard?:(current:Preferences)=>void): Promise<Preferences> {
    const prior = pending.get(profile) ?? read(profile);
    const next = prior.catch(() => read(profile)).then(async current => {
      guard?.(current);
      const values = cleanPrefs(record(input));
      if (values.locale && !coreLocales.includes(values.locale as typeof coreLocales[number]) && !(await installed(values.locale))) {
        throw new Error('Install the selected display language first');
      }
      const value = { ...current, ...values };
      if (!privateMode) {
        const file = profileFile(profile);
        await mkdir(path.dirname(file), { recursive: true });
        const temp = `${file}.${randomUUID()}.tmp`;
        try {
          await writeFile(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
          guard?.(current);
          await rename(temp, file);
        } finally {
          await rm(temp, { force: true });
        }
      }
      cache.set(profile, value);
      return value;
    });
    pending.set(profile, next);
    void next.finally(() => { if (pending.get(profile) === next) pending.delete(profile); }).catch(() => {});
    return next;
  }

  return {
    read,
    update,
    async list() {
      return { core: coreLocales, source, canDownload: source !== null, optional: await Promise.all(optionalLocales.map(async locale => {
        const present = Boolean(await installed(locale));
        return { locale, ...catalog.packs[locale], installed: present, status: present ? 'installed' : source ? 'available' : 'source-unconfigured' };
      })) };
    },
    async strings(locale: unknown) {
      assertLocale(locale);
      const core = coreLocales.includes(locale as typeof coreLocales[number]) ? locale : 'en-US';
      const base = record(JSON.parse(await readFile(path.join(assetRoot, 'languages', 'core', `${core}.json`), 'utf8')));
      if (locale === core) return base;
      const overlay = await installed(locale);
      if (!overlay) throw new Error('Display language is unavailable');
      return { ...base, locale, renderer: { ...record(base.renderer), ...overlay } };
    },
    async install(locale: unknown) {
      assertLocale(locale);
      const expected = catalog.packs[locale];
      if (!expected) throw new Error('This display language is built in');
      let bytes: Buffer;
      if (bundledPacksRoot) {
        try {
          bytes = await bundledBytes(path.join(bundledPacksRoot, `${locale}.json`), expected.bytes);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('The bundled language package is missing');
          throw error;
        }
      } else {
        if (!catalog.origin) throw new Error('The download source for this release is unavailable');
        const root = new URL(catalog.origin);
        if (root.protocol !== 'https:' || root.username || root.password || root.search || root.hash) throw new Error('Invalid language package origin');
        const url = new URL(`${encodeURIComponent(locale)}.json`, root);
        const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
        bytes = await optionalBytes(response, expected.bytes);
      }
      verifyPack(locale, bytes);
      await mkdir(packsRoot, { recursive: true });
      const destination = packFile(locale);
      const temp = `${destination}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
        await rename(temp, destination);
      } finally {
        await rm(temp, { force: true });
      }
      return { locale, installed: true };
    },
    async remove(locale: unknown, current: Preferences) {
      assertLocale(locale);
      if (!catalog.packs[locale]) throw new Error('This display language is built in');
      if (current.locale === locale || [...cache.values()].some(value => value.locale === locale)) throw new Error('Select a different display language before removing this pack');
      await rm(packFile(locale), { force: true });
      return { locale, installed: false };
    },
  };
}
