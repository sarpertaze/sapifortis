import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, zstdDecompressSync } from 'node:zlib';
import { coreTranslationPairs, translationPairIds, type TranslationPairId, type TranslationPairStatus } from '../shared/translation-packs';
import { AssetError, assetResumeFile, readBoundedFile, regularFile, transferAsset, type AssetFetch } from './asset-transfer';
import artifactManifest from './bergamot-artifacts.json';
import type { BergamotBuffers } from './bergamot-worker';

const downloadHosts = new Set(['raw.githubusercontent.com', 'storage.googleapis.com']);
const attachmentHost = 'firefox-settings-attachments.cdn.mozilla.net';
const attachmentHosts = new Set([attachmentHost]);
const keys = ['model', 'vocab', 'lex', 'wasm', 'glue'] as const;
type FileKey = typeof keys[number] | 'targetVocab';
type Encoding = 'gzip' | 'zstd' | 'raw';
interface Asset { url: string; encoding: string; bytes: number; sha256: string; packedBytes: number; packedSha256: string }
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function artifacts(pair: TranslationPairId): Record<typeof keys[number], Asset> & { targetVocab?: Asset } {
  return { ...artifactManifest.pairs[pair], ...artifactManifest.runtime };
}

function filesFor(pair: TranslationPairId): readonly FileKey[] {
  return artifacts(pair).targetVocab ? [...keys, 'targetVocab'] : keys;
}

async function realDirectory(directory: string, create = false): Promise<boolean> {
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const found = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!found) return false;
  if (!found.isDirectory() || found.isSymbolicLink()) throw new AssetError('Translation storage contains an unexpected directory type.');
  return true;
}

function decode(input: Buffer, asset: Asset): Buffer {
  if (input.length !== asset.packedBytes || sha256(input) !== asset.packedSha256) throw new AssetError('The translation download failed the integrity check.');
  const encoding = asset.encoding as Encoding;
  const value = encoding === 'raw' ? input : encoding === 'gzip' ? gunzipSync(input, { maxOutputLength: asset.bytes })
    : zstdDecompressSync(input, { maxOutputLength: asset.bytes });
  if (value.length !== asset.bytes || sha256(value) !== asset.sha256) throw new AssetError('The translation asset failed the integrity check.');
  return value;
}

async function cleanup(directory: string, pair: TranslationPairId): Promise<void> {
  for (const key of filesFor(pair)) {
    for (const path of [join(directory, key), join(directory, `${key}.part`), assetResumeFile(join(directory, `${key}.part`))]) {
      await rm(path, { force: true });
    }
  }
  await rmdir(directory);
}

export class TranslationPairStore {
  readonly #states = new Map<TranslationPairId, TranslationPairStatus['state']>();
  readonly #busy = new Set<TranslationPairId>();
  readonly #received = new Map<TranslationPairId, number>();
  readonly #bundled = new Set<TranslationPairId>();

  constructor(private readonly directory: string, private readonly fetch: AssetFetch, private readonly limitKiB: () => number,
    private readonly publish: () => void, private readonly bundledDirectory?: string,
    private readonly systemFetch: AssetFetch = globalThis.fetch) {}

  #assetPath(directory: string, pair: TranslationPairId, key: FileKey, bundled: boolean): string {
    return bundled && (key === 'wasm' || key === 'glue') ? join(directory, key) : join(directory, pair, key);
  }

  status(): TranslationPairStatus[] {
    return translationPairIds.map((id) => ({ id, state: this.#states.get(id) ?? 'not-installed',
      bytes: Object.values(artifacts(id)).reduce((total, asset) => total + asset.packedBytes, 0), receivedBytes: this.#received.get(id),
      ...(this.#bundled.has(id) ? { bundled: true } : {}) }));
  }

  async inspect(): Promise<void> {
    const bundledRoot = this.bundledDirectory && await realDirectory(this.bundledDirectory) ? this.bundledDirectory : undefined;
    if (!bundledRoot && !await realDirectory(this.directory)) return;
    for (const pair of translationPairIds) {
      if (this.#busy.has(pair)) continue;
      this.#busy.add(pair);
      try {
        const bundled = Boolean(bundledRoot && coreTranslationPairs.some(id => id === pair));
        if (bundled) this.#bundled.add(pair);
        const root = bundled ? bundledRoot! : this.directory;
        if (!await realDirectory(join(root, pair))) { this.#states.set(pair, bundled ? 'invalid' : 'not-installed'); continue; }
        const manifest = artifacts(pair);
        const expected = filesFor(pair);
        const files = await Promise.all(expected.map(key => regularFile(this.#assetPath(root, pair, key, bundled))));
        this.#states.set(pair, files.every((file, i) => file?.size === manifest[expected[i]]!.bytes) ? 'installed' : 'invalid');
      } catch { this.#states.set(pair, 'invalid'); }
      finally { this.#busy.delete(pair); }
    }
    this.publish();
  }

  async install(pair: TranslationPairId, signal: AbortSignal): Promise<void> {
    if (this.#busy.has(pair)) throw new AssetError('Another operation is using this translation pair.');
    if (this.#states.get(pair) === 'installed') return;
    if (this.#bundled.has(pair)) throw new AssetError('The bundled translation pair failed verification.');
    this.#busy.add(pair);
    this.#states.set(pair, 'installing');
    this.publish();
    const stage = join(this.directory, `.stage-${randomUUID()}`);
    const destination = join(this.directory, pair);
    let staged = false;
    let received = 0;
    try {
      await realDirectory(this.directory, true);
      if (await realDirectory(destination)) throw new AssetError('Remove the invalid pair before downloading it again.');
      await mkdir(stage, { mode: 0o700 });
      staged = true;
      const manifest = artifacts(pair);
      for (const key of filesFor(pair)) {
        signal.throwIfAborted();
        const asset = manifest[key]!;
        const partial = join(stage, `${key}.part`);
        const url = new URL(asset.url);
        // Mozilla Remote Settings attachments return HTTP 406 through Chromium's asset session.
        const attachment = url.hostname === attachmentHost;
        await transferAsset({ url, hosts: attachment ? attachmentHosts : downloadHosts, artifactId: asset.packedSha256, expectedBytes: asset.packedBytes,
          partial, fetch: attachment ? this.systemFetch : this.fetch, route: attachment ? 'system-single-stream' : 'chromium-single-stream',
          limitKiB: this.limitKiB(), signal,
          progress: (bytes) => { this.#received.set(pair, received + bytes); this.publish(); },
        });
        const raw = decode(await readBoundedFile(partial, asset.packedBytes), asset);
        signal.throwIfAborted();
        await writeFile(join(stage, key), raw, { flag: 'wx', mode: 0o600, flush: true });
        await rm(partial, { force: true });
        await rm(assetResumeFile(partial), { force: true });
        received += asset.packedBytes;
      }
      signal.throwIfAborted();
      await rename(stage, destination);
      staged = false;
      this.#states.set(pair, 'installed');
    } catch (error) {
      this.#states.set(pair, await realDirectory(destination).catch(() => true) ? 'invalid' : 'not-installed');
      throw error;
    } finally {
      if (staged) await cleanup(stage, pair).catch(() => {});
      this.#busy.delete(pair);
      this.#received.delete(pair);
      this.publish();
    }
  }

  async load(pair: TranslationPairId, signal: AbortSignal): Promise<BergamotBuffers> {
    if (this.#busy.has(pair) || this.#states.get(pair) !== 'installed') throw new AssetError('The offline translation pair is not installed.');
    const bundled = this.#bundled.has(pair);
    const directory = bundled ? this.bundledDirectory! : this.directory;
    this.#busy.add(pair);
    try {
      if (!await realDirectory(directory) || !await realDirectory(join(directory, pair))) throw new AssetError('The offline translation pair is missing.');
      const manifest = artifacts(pair);
      const files = {} as BergamotBuffers;
      for (const key of filesFor(pair)) {
        signal.throwIfAborted();
        const asset = manifest[key]!;
        const value = await readBoundedFile(this.#assetPath(directory, pair, key, bundled), asset.bytes);
        if (value.length !== asset.bytes || sha256(value) !== asset.sha256) throw new AssetError('The offline translation pair failed verification.');
        files[key] = value;
      }
      signal.throwIfAborted();
      return files;
    } catch (error) {
      if (!signal.aborted) { this.#states.set(pair, 'invalid'); this.publish(); }
      throw error;
    } finally { this.#busy.delete(pair); }
  }

  async remove(pair: TranslationPairId): Promise<void> {
    if (this.#bundled.has(pair)) throw new AssetError('This translation pair is included with the browser.');
    if (this.#busy.has(pair)) throw new AssetError('Another operation is using this translation pair.');
    this.#busy.add(pair);
    try {
      const directory = join(this.directory, pair);
      if (!await realDirectory(this.directory) || !await realDirectory(directory)) return;
      const removed = join(this.directory, `.removed-${randomUUID()}`);
      await rename(directory, removed);
      this.#states.set(pair, 'not-installed');
      await cleanup(removed, pair);
    } finally { this.#busy.delete(pair); this.publish(); }
  }
}
