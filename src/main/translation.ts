import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';

export interface TranslationArtifact { url: string; bytes: number; sha256: string; packedBytes: number; packedSha256: string; encoding: string }
export interface TranslationRegistry {
  runtimeVersion: string;
  runtime: { wasm: TranslationArtifact; glue: TranslationArtifact };
  pairs: Record<string, Record<string, TranslationArtifact>>;
}
const included = ['en-tr', 'tr-en', 'en-sv', 'sv-en'];
const additional = ['de-en', 'en-de', 'es-en', 'en-es', 'fr-en', 'en-fr'];
const evaluationPairs = ['pt','ru','ar','zh'].flatMap(code=>[code+'-en','en-'+code]);
const language = (locale: unknown) => typeof locale === 'string' ? locale.split('-')[0].toLowerCase() : '';
export const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function direction(source: string, target: string, pairs: string[]) {
  if (!source || !target || source === target) return [];
  const direct = `${source}-${target}`;
  if (pairs.includes(direct)) return [direct];
  if ((source === 'tr' && target === 'sv') || (source === 'sv' && target === 'tr')) return [`${source}-en`, `en-${target}`];
  return [];
}

async function artifactBytes(entry: TranslationArtifact) {
  const url = new URL(entry.url);
  const cloudModel = url.origin === 'https://storage.googleapis.com' && url.pathname.startsWith('/moz-fx-translations-data--303e-prod-translations-data/');
  const settingsModel = url.origin === 'https://firefox-settings-attachments.cdn.mozilla.net' && url.pathname.startsWith('/main-workspace/translations-models/');
  if (!cloudModel && !settingsModel) {
    throw new Error('This translation package has an unapproved publisher location');
  }
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body) throw new Error(`Translation publisher returned status ${response.status}`);
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > entry.packedBytes) throw new Error('Translation package exceeded its pinned size');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const packed = Buffer.concat(chunks, length);
  if (length !== entry.packedBytes || hash(packed) !== entry.packedSha256) throw new Error('Translation package failed its compressed SHA-256 check');
  if (!['gzip', 'raw'].includes(entry.encoding)) throw new Error('Unsupported translation package encoding');
  const content = entry.encoding === 'gzip' ? gunzipSync(packed, { maxOutputLength: entry.bytes }) : packed;
  if (content.length !== entry.bytes || hash(content) !== entry.sha256) throw new Error('Translation package failed its content SHA-256 check');
  return content;
}

export function createTranslation(runtimeRoot: string, dataRoot: string, registryFile: string, evaluation=false) {
  // Additional language trials use the isolated test root and never expand install/remove privileges.
  const supported=[...included,...additional,...(evaluation?evaluationPairs:[])];
  const optionalRoot = path.join(dataRoot, 'Translation');
  const installing = new Set<string>();
  let registryPromise: Promise<TranslationRegistry> | undefined;
  const getRegistry = () => registryPromise ??= readFile(registryFile, 'utf8').then(value => JSON.parse(value) as TranslationRegistry);
  let worker: Worker | undefined;
  let busy = false;
  let idle: NodeJS.Timeout | undefined;
  const modelDirectory = (pair: string) => path.join(included.includes(pair) ? runtimeRoot : optionalRoot, pair);

  async function hasPair(pair: string) {
    const registry = await getRegistry();
    const files = registry.pairs[pair];
    if (!files) return false;
    try {
      const match = await Promise.all(Object.entries(files).map(async ([role, spec]) => {
        const file = await stat(path.join(modelDirectory(pair), `${role}.bin`));
        return file.isFile() && file.size === spec.bytes;
      }));
      return match.every(Boolean);
    } catch { return false; }
  }

  async function hasRuntime() {
    try {
      await Promise.all(['bergamot-translator.js', 'bergamot-translator.wasm'].map(name => access(path.join(runtimeRoot, name))));
      return true;
    } catch { return false; }
  }

  function dispose() {
    clearTimeout(idle);
    if (worker) void worker.terminate();
    worker = undefined;
  }

  function run(text: string, pairs: string[]) {
    if (busy) throw new Error('An offline translation is already running');
    busy = true;
    clearTimeout(idle);
    const current = worker ??= new Worker(path.join(__dirname, 'translation-worker.cjs'), {
      workerData: { runtimeRoot, registryFile }, resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 8 },
    });
    return new Promise<{ text: string; route: string[] }>((resolve, reject) => {
      const id = randomUUID();
      const handle = setTimeout(() => {
        finish(new Error('Offline translation timed out'));
        dispose();
      }, 45_000);
      const onMessage = (message: { id: string; text?: string; error?: string }) => {
        if (message.id !== id) return;
        if (message.error || typeof message.text !== 'string') finish(new Error(message.error ?? 'Invalid translation result'));
        else finish(undefined, { text: message.text, route: pairs });
      };
      const onError = () => { worker = undefined; finish(new Error('Offline translation worker could not start')); };
      const onExit = () => { worker = undefined; finish(new Error('Offline translation worker exited')); };
      const finish = (error?: Error, result?: { text: string; route: string[] }) => {
        clearTimeout(handle);
        current.off('message', onMessage);
        current.off('error', onError);
        current.off('exit', onExit);
        busy = false;
        idle = setTimeout(dispose, 30_000);
        idle.unref();
        if (error) reject(error);
        else if (result) resolve(result);
      };
      current.on('message', onMessage);
      current.once('error', onError);
      current.once('exit', onExit);
      current.postMessage({ id, text, models: pairs.map(pair => ({ pair, directory: modelDirectory(pair) })) });
    });
  }

  return {
    async status() {
      const available = await hasRuntime();
      const pairs = await Promise.all(supported.map(async pair => ({ pair, included: included.includes(pair), installed: await hasPair(pair) })));
      return { available, backend: 'Bergamot / WebAssembly', pairs, installed: pairs.filter(item => item.installed).map(item => item.pair) };
    },
    async translate(payload: Record<string, unknown>) {
      const source = language(payload.source);
      const target = language(payload.target);
      const pairs = direction(source, target, supported);
      if (pairs.length === 0) throw new Error('This translation direction is unavailable');
      if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 4000) throw new Error('Enter up to 4,000 characters to translate');
      if (!(await hasRuntime()) || !(await Promise.all(pairs.map(hasPair))).every(Boolean)) throw new Error('Install the required offline translation package');
      return run(payload.text, pairs);
    },
    async install(payload: Record<string, unknown>) {
      const pair = typeof payload.pair === 'string' ? payload.pair : '';
      if (!additional.includes(pair)) throw new Error('This optional translation direction is unavailable');
      if (installing.has(pair)) throw new Error('This translation package is already downloading');
      if (await hasPair(pair) && payload.repair !== true) return { pair, installed: true };
      installing.add(pair);
      const temp = path.join(optionalRoot, `staging-${randomUUID()}`);
      const prior = path.join(optionalRoot, `replaced-${randomUUID()}`);
      const destination = modelDirectory(pair);
      let saved = false;
      try {
        const files = (await getRegistry()).pairs[pair];
        const buffers = await Promise.all(Object.entries(files).map(async ([role, artifact]) => [role, await artifactBytes(artifact)] as const));
        await mkdir(temp, { recursive: true });
        await Promise.all(buffers.map(([role, bytes]) => writeFile(path.join(temp, `${role}.bin`), bytes, { flag: 'wx' })));
        if (busy) throw new Error('Wait for the active translation to finish before replacing its model');
        dispose();
        try { await rename(destination, prior); saved = true; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        try { await rename(temp, destination); }
        catch (error) {
          if (saved) await rename(prior, destination);
          throw error;
        }
        if (saved) await rm(prior, { recursive: true, force: true });
        return { pair, installed: true };
      } finally {
        installing.delete(pair);
        await rm(temp, { recursive: true, force: true });
      }
    },
    async remove(payload: Record<string, unknown>) {
      const pair = typeof payload.pair === 'string' ? payload.pair : '';
      if (!additional.includes(pair) || installing.has(pair) || busy) throw new Error('This translation package cannot be removed now');
      dispose();
      await rm(modelDirectory(pair), { recursive: true, force: true });
      return { pair, installed: false };
    },
    dispose,
  };
}
