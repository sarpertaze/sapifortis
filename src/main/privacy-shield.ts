import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { OnBeforeRequestListenerDetails, WebContents } from 'electron';

interface Context { profileId: string; privateMode: boolean; activeContents?: WebContents }
interface Profile { enabled: boolean; blocked: number; exceptions: Set<string> }
interface NativeFilter { matches(url: string, source: string, kind: string, method: string): boolean }
type NativeModule = { FilterEngine: new (rules: string) => NativeFilter };

const requireNative = createRequire(__filename);
const resourceTypes: Record<string, string> = {
  subFrame: 'subdocument', stylesheet: 'stylesheet', script: 'script', image: 'image',
  font: 'font', object: 'object', xhr: 'xmlhttprequest', ping: 'ping', media: 'media', webSocket: 'websocket', other: 'other',
};

function website(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return ['https:', 'http:'].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

export function createPrivacyShield(options: { nativeRoot: string; rulesFile?: string; dataRoot?: string }) {
  const profiles = new Map<string, Profile>();
  let engine: NativeFilter | undefined;
  let failure: string | undefined;
  if (options.rulesFile) {
    try {
      const addon = requireNative(path.join(options.nativeRoot, 'privacy', 'privacy-shield.node')) as NativeModule;
      engine = new addon.FilterEngine(readFileSync(options.rulesFile, 'utf8'));
    } catch {
      failure = 'The native network filter could not be initialized.';
    }
  } else failure = 'The project network rules are unavailable.';

  function preferenceFile(context: Context) {
    if (context.privateMode || !options.dataRoot) return null;
    const key = createHash('sha256').update(context.profileId).digest('hex');
    return path.join(options.dataRoot, 'Privacy', `${key}.json`);
  }

  function profile(context: Context) {
    let prefs = profiles.get(context.profileId);
    if (!prefs) {
      prefs = { enabled: true, blocked: 0, exceptions: new Set() };
      const file = preferenceFile(context);
      if (file) {
        try {
          const saved = JSON.parse(readFileSync(file, 'utf8')) as { enabled?: unknown; exceptions?: unknown };
          if (typeof saved.enabled === 'boolean') prefs.enabled = saved.enabled;
          if (Array.isArray(saved.exceptions) && saved.exceptions.length <= 100) {
            for (const item of saved.exceptions) {
              const origin = typeof item === 'string' ? website(item) : null;
              if (origin) prefs.exceptions.add(origin);
            }
          }
        } catch { /* A damaged preference falls back to the conservative default. */ }
      }
      profiles.set(context.profileId, prefs);
    }
    return prefs;
  }

  function status(context: Context) {
    const prefs = profile(context);
    return { enabled: prefs.enabled, available: Boolean(engine), blocked: prefs.blocked,
      exceptions: [...prefs.exceptions], backend: engine ? 'Rust / Node-API' : 'unavailable', reason: failure };
  }

  return {
    status,
    update(context: Context, input: unknown) {
      if (!input || typeof input !== 'object') throw new Error('Invalid Privacy Shield preference');
      const values = input as { enabled?: unknown; exception?: unknown };
      const current = profile(context);
      const prefs = { ...current, exceptions: new Set(current.exceptions) };
      if (typeof values.enabled === 'boolean') prefs.enabled = values.enabled;
      if (typeof values.exception === 'boolean') {
        const site = website(context.activeContents?.getURL());
        if (!site) throw new Error('Open the website before updating its exception');
        if (values.exception && (prefs.exceptions.size < 100 || prefs.exceptions.has(site))) prefs.exceptions.add(site);
        if (!values.exception) prefs.exceptions.delete(site);
      }
      const file = preferenceFile(context);
      if (file) {
        mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.${randomUUID()}.tmp`;
        try {
          writeFileSync(temp, JSON.stringify({ enabled: prefs.enabled, exceptions: [...prefs.exceptions] }), { flag: 'wx' });
          renameSync(temp, file);
        } finally {
          rmSync(temp, { force: true });
        }
      }
      profiles.set(context.profileId, prefs);
      return status(context);
    },
    check(details: OnBeforeRequestListenerDetails, context: Context) {
      if (!engine || details.resourceType === 'mainFrame') return false;
      const prefs = profile(context);
      if (!prefs.enabled) return false;
      const source = website(details.webContents?.getURL() ?? details.referrer);
      if (!source || prefs.exceptions.has(source)) return false;
      const type = resourceTypes[details.resourceType] ?? 'other';
      if (!engine.matches(details.url, source, type, details.method)) return false;
      prefs.blocked += 1;
      return true;
    },
  };
}
