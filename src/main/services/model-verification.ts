import { safeStorage } from 'electron';
import { createHash } from 'node:crypto';
import { lstatSync, type BigIntStats } from 'node:fs';
import { open } from 'node:fs/promises';
import type { BrowserDataStore } from './data-store.js';
import type { ModelPin } from './model-registry.js';

type Artifact = Pick<ModelPin, 'name' | 'bytes' | 'sha256'>;
const key = (model: Artifact) => 'ai.verified.' + model.sha256;

function stamp(info: BigIntStats | undefined, model: Artifact) {
  if (!info?.isFile() || info.nlink !== 1n || info.size !== BigInt(model.bytes)) return;
  return [model.sha256, info.dev, info.ino, info.size, info.birthtimeNs, info.mtimeNs, info.ctimeNs].join(':');
}

function inspect(file: string) {
  try { return lstatSync(file, { bigint: true, throwIfNoEntry: false }); }
  catch { return undefined; }
}

// The encrypted receipt attests to one exact profile, path, publisher pin and file identity.
// Unsupported storage, unavailable file IDs and invalid receipts never authorize a cache hit.
function receipt(profile: string, file: string, value: string, info: BigIntStats | undefined) {
  if (!info?.ino || !info.ctimeNs || !info.birthtimeNs) return;
  return JSON.stringify(['sapifortis.gguf.v1', profile, file, value]);
}

export class ModelVerification {
  private readonly verified = new Map<string, string>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly revisions = new Map<string, number>();
  private readonly shutdown = new AbortController();

  constructor(private readonly data: BrowserDataStore) {}

  status(file: string, model: Artifact) {
    const info = inspect(file);
    const value = stamp(info, model);
    const ready = Boolean(value && info?.ino && this.verified.get(file) === value);
    if (!ready) this.verified.delete(file);
    return { installed: Boolean(info?.isFile()), ready };
  }

  busy(file: string) { return this.pending.has(file); }

  invalidate(profile: string, file: string, model: Artifact) {
    this.revisions.set(file, (this.revisions.get(file) ?? 0) + 1);
    this.verified.delete(file);
    if (!this.shutdown.signal.aborted) {
      try { this.data.saveSetting(profile, key(model), null); } catch { /* Cache maintenance is optional. */ }
    }
  }

  async restore(profile: string, file: string, model: Artifact) {
    if (this.status(file, model).ready || this.busy(file) || process.platform !== 'win32') return;
    const info = inspect(file);
    const value = stamp(info, model);
    const expected = value && receipt(profile, file, value, info);
    if (!expected) return;
    const revision = this.revisions.get(file);
    try {
      const saved = this.data.setting<unknown>(profile, key(model));
      if (typeof saved !== 'string' || saved.length > 8192 || !saved || !(await safeStorage.isAsyncEncryptionAvailable())) return;
      const encrypted = Buffer.from(saved, 'base64');
      if (encrypted.toString('base64') !== saved) return;
      const { result } = await safeStorage.decryptStringAsync(encrypted);
      if (this.shutdown.signal.aborted || this.revisions.get(file) !== revision || result !== expected) return;
      if (value && stamp(inspect(file), model) === value) this.verified.set(file, value);
    } catch { /* A corrupt or unreadable cache requires a new hash. */ }
  }

  async verify(profile: string, file: string, model: Artifact, force: boolean, progress?: (bytes: number) => void) {
    this.shutdown.signal.throwIfAborted();
    if (!force) await this.restore(profile, file, model);
    this.shutdown.signal.throwIfAborted();
    let hash = this.pending.get(file);
    if (!hash && !force && this.status(file, model).ready) return;
    const expected = stamp(inspect(file), model);
    if (!expected) {
      this.invalidate(profile, file, model);
      throw new Error(`Install or reverify ${model.name} in Model Hub.`);
    }
    if (!hash) {
      this.invalidate(profile, file, model);
      hash = this.hashAndSave(profile, file, model, expected, progress).finally(() => this.pending.delete(file));
      this.pending.set(file, hash);
    }
    await hash;
    if (this.verified.get(file) !== expected || stamp(inspect(file), model) !== expected) throw new Error('The model changed during verification.');
  }

  private async hashAndSave(profile: string, file: string, model: Artifact, expected: string, progress?: (bytes: number) => void) {
    const revision = this.revisions.get(file);
    const changed = () => {
      this.shutdown.signal.throwIfAborted();
      if (revision !== this.revisions.get(file) || stamp(inspect(file), model) !== expected) {
        throw new Error('The model changed during verification.');
      }
    };
    const handle = await open(file, 'r');
    try {
      if (stamp(await handle.stat({ bigint: true }), model) !== expected) throw new Error('The model changed before verification.');
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of handle.createReadStream({
        autoClose: false, signal: this.shutdown.signal, highWaterMark: 1024 * 1024,
      })) {
        hash.update(chunk);
        bytes += chunk.length;
        progress?.(bytes);
      }
      if (hash.digest('hex') !== model.sha256) throw new Error(`The ${model.name} model checksum does not match the registry.`);
      if (stamp(await handle.stat({ bigint: true }), model) !== expected) throw new Error('The model changed during verification.');
    } finally {
      await handle.close();
    }
    changed();
    const value = receipt(profile, file, expected, inspect(file));
    if (value && process.platform === 'win32') {
      let encrypted: Buffer | undefined;
      try {
        if (await safeStorage.isAsyncEncryptionAvailable()) encrypted = await safeStorage.encryptStringAsync(value);
      } catch { /* Retain only the in-memory result when OS protection is unavailable. */ }
      changed();
      if (encrypted) {
        try { this.data.saveSetting(profile, key(model), encrypted.toString('base64')); } catch { /* Optional cache. */ }
      }
    }
    this.verified.set(file, expected);
  }

  dispose() {
    this.shutdown.abort();
    this.verified.clear();
  }
}
