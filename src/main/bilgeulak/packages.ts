import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const MODEL_FILE = 'sapifortis-bilgeulak-v1.gguf';
const files = [MODEL_FILE, 'manifest.json', 'manifest.sig'];
const limit = 256 * 1024 * 1024;
const digest = /^[a-f0-9]{64}$/u;
const slotName = /^model-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
const locks = new Set<string>();
export type PackageTrust = { publicKeyPem: string; manifestSha256: readonly string[] };
export type Manifest = {
  id: 'bilgeulak-v1'; version: '1.0'; revision: number; quantization: 'F16' | 'Q4_K_M' | 'Q5_K_M' | 'Q8_0';
  sha256: string; bytes: number; license: string; tokenizerSha256: string; chatFormatSha256: string; checkpointSha256: string;
};
type Pointer = { active: string; previous?: string };
type Installed = { model: string; manifest: Manifest };
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
function requireValid(condition: unknown, code = 'invalid_package'): asserts condition {
  if (!condition) throw Error(code);
}

async function directory(dir: string) {
  requireValid(path.isAbsolute(dir) && !dir.startsWith('\\\\') && !dir.split(/[\\/]/u).includes('..'), 'unsafe_path');
  // Reject junctions in ancestors as well as a redirected package directory.
  for (let p = path.resolve(dir); p !== path.dirname(p); p = path.dirname(p)) {
    requireValid((await fs.lstat(p)).isDirectory(), 'unsafe_path');
  }
}
async function contents(dir: string, partial = false) {
  await directory(dir);
  const list = await fs.readdir(dir);
  requireValid((partial || list.length === files.length) && list.every(name => files.includes(name)), 'unexpected_files');
  return list;
}
function stamp(stat: BigIntStats) {
  requireValid(stat.isFile() && stat.nlink === 1n && stat.ino, 'unsafe_path');
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs, stat.birthtimeNs].join(':');
}
// Bound both the initial size and actual reads. Re-check the opened file identity after streaming.
async function read(file: string, max: number, each: (part: Buffer) => Promise<void>, signal?: AbortSignal) {
  const stat = await fs.lstat(file, { bigint: true });
  const id = stamp(stat);
  requireValid(stat.size > 0 && stat.size <= BigInt(max), 'invalid_size');
  const handle = await fs.open(file, 'r');
  try {
    requireValid(stamp(await handle.stat({ bigint: true })) === id, 'package_changed');
    let bytes = 0;
    const block = Buffer.alloc(Math.min(max, 256 * 1024));
    while (bytes < Number(stat.size)) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(block, 0, Math.min(block.length, Number(stat.size) - bytes));
      requireValid(bytesRead > 0, 'package_changed');
      bytes += bytesRead;
      await each(block.subarray(0, bytesRead));
    }
    signal?.throwIfAborted();
    requireValid(stamp(await handle.stat({ bigint: true })) === id &&
      stamp(await fs.lstat(file, { bigint: true })) === id, 'package_changed');
  } finally { await handle.close(); }
}
async function small(file: string, max: number) {
  const parts: Buffer[] = [];
  await read(file, max, async p => { parts.push(Buffer.from(p)); });
  return Buffer.concat(parts);
}
function parse(raw: Buffer, keys: string[]) {
  const json = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  const record = JSON.parse(json);
  requireValid(record && typeof record === 'object' && !Array.isArray(record) && Object.keys(record).every(k => keys.includes(k)));
  const members = [...json.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/gu)].filter(m => m[1]);
  requireValid(members.length === Object.keys(record).length);
  return record;
}
async function metadata(dir: string, trust?: PackageTrust) {
  requireValid(trust, 'model_unavailable');
  await contents(dir);
  const raw = await small(path.join(dir, 'manifest.json'), 4096);
  requireValid(trust.manifestSha256.includes(createHash('sha256').update(raw).digest('hex')), 'unpinned_manifest');
  const signature = await small(path.join(dir, 'manifest.sig'), 64);
  const key = createPublicKey(trust.publicKeyPem);
  requireValid(key.asymmetricKeyType === 'ed25519' && signature.length === 64 &&
    verify(null, raw, key, signature), 'invalid_signature');
  const manifest = parse(raw, ['id','version','revision','quantization','bytes','license','sha256',
    'tokenizerSha256','chatFormatSha256','checkpointSha256']) as Manifest;
  requireValid(manifest.id === 'bilgeulak-v1' && manifest.version === '1.0' &&
    Number.isSafeInteger(manifest.revision) && manifest.revision > 0 &&
    ['F16','Q4_K_M','Q5_K_M','Q8_0'].includes(manifest.quantization) &&
    Number.isSafeInteger(manifest.bytes) && manifest.bytes >= 24 && manifest.bytes <= limit &&
    typeof manifest.license === 'string' && manifest.license.trim() && manifest.license.length <= 256 &&
    [manifest.sha256, manifest.tokenizerSha256, manifest.chatFormatSha256, manifest.checkpointSha256]
      .every(h => typeof h === 'string' && digest.test(h)));
  return { manifest, raw, signature };
}
async function modelBytes(file: string, manifest: Manifest, signal?: AbortSignal,
  output?: fs.FileHandle, progress?: (bytes: number) => void) {
  const sha = createHash('sha256');
  const header = Buffer.alloc(24);
  let bytes = 0;
  await read(file, manifest.bytes, async part => {
    if (bytes < header.length) part.copy(header, bytes, 0, header.length - bytes);
    sha.update(part);
    if (output) await output.writeFile(part);
    bytes += part.length;
    progress?.(bytes);
  }, signal);
  requireValid(bytes === manifest.bytes && sha.digest('hex') === manifest.sha256, 'invalid_digest');
  requireValid(header.subarray(0, 4).equals(Buffer.from('GGUF')) && header.readUInt32LE(4) === 3 &&
    header.readBigUInt64LE(8) > 0n && header.readBigUInt64LE(16) > 0n, 'invalid_gguf');
}

// Main process only. Neither the public key, the allowed manifest hashes nor staging paths
// may be supplied through a model proposal, agent tool, renderer preference or package.
export class PackageStore {
  private readonly root: string;
  private readonly trust?: PackageTrust;
  constructor(productRoot: string, trust?: PackageTrust) {
    requireValid(path.isAbsolute(productRoot), 'unsafe_path');
    this.root = path.join(productRoot, 'bilgeulak-v1');
    this.trust = trust && structuredClone(trust);
  }
  private async exclusive<T>(task: () => Promise<T>) {
    const key = this.root.toLowerCase();
    requireValid(!locks.has(key), 'package_busy');
    locks.add(key);
    try { return await task(); } finally { locks.delete(key); }
  }
  private async pointer(): Promise<Pointer | undefined> {
    try {
      await directory(this.root);
      const raw = await small(path.join(this.root, 'active.json'), 256);
      const p = parse(raw, ['active','previous']);
      requireValid(typeof p.active === 'string' && slotName.test(p.active) &&
        (p.previous === undefined || (typeof p.previous === 'string' && slotName.test(p.previous) && p.active !== p.previous)),
        'unsafe_path');
      return p;
    } catch (error) { if (!absent(error)) throw error; }
  }
  private async commit(pointer: Pointer, signal?: AbortSignal) {
    await directory(this.root);
    const name = path.join(this.root, 'index-' + randomUUID());
    const file = await fs.open(name, 'wx');
    try {
      try { await file.writeFile(JSON.stringify(pointer)); await file.sync(); }
      finally { await file.close(); }
      signal?.throwIfAborted();
      await fs.rename(name, path.join(this.root, 'active.json'));
    } catch (error) {
      await fs.rm(name, { force: true });
      throw error;
    }
  }
  private async verified(slot: string, signal?: AbortSignal): Promise<Installed> {
    const dir = path.join(this.root, slot);
    const { manifest } = await metadata(dir, this.trust);
    const model = path.join(dir, MODEL_FILE);
    await modelBytes(model, manifest, signal);
    return { model, manifest };
  }
  private async ownedFiles(slot: string) {
    const dir = path.join(this.root, slot);
    let list;
    try { list = await contents(dir, true); }
    catch (error) { if (absent(error)) return; throw error; }
    for (const name of list) stamp(await fs.lstat(path.join(dir, name), { bigint: true }));
    return { dir, list };
  }
  private async discard(slot: string) {
    const owned = await this.ownedFiles(slot);
    if (!owned) return;
    const { dir, list } = owned;
    for (const name of list) await fs.unlink(path.join(dir, name));
    await fs.rmdir(dir);
  }
  async active(signal?: AbortSignal): Promise<Installed | undefined> {
    signal?.throwIfAborted();
    if (!this.trust) return;
    const pointer = await this.pointer();
    if (pointer) return this.verified(pointer.active, signal);
  }
  async install(stagingDir: string, signal?: AbortSignal, progress?: (bytes: number) => void) {
    return this.exclusive(async () => {
      signal?.throwIfAborted();
      const { manifest, raw, signature } = await metadata(stagingDir, this.trust);
      await directory(path.dirname(this.root));
      try { await fs.mkdir(this.root); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      await directory(this.root);
      const space = await fs.statfs(this.root, { bigint: true });
      requireValid(space.bavail * space.bsize >= BigInt(manifest.bytes + 1024 * 1024), 'insufficient_space');
      const old = await this.pointer();
      let previous: string | undefined;
      for (const ref of [old?.active, old?.previous]) {
        if (!ref) continue;
        let valid;
        try { valid = await this.verified(ref, signal); }
        catch { signal?.throwIfAborted(); continue; }
        requireValid(manifest.revision >= valid.manifest.revision, 'older_revision');
        previous = ref;
        break;
      }
      const slot = 'model-' + randomUUID();
      const dir = path.join(this.root, slot);
      await fs.mkdir(dir);
      let committed = false;
      try {
        await fs.writeFile(path.join(dir, 'manifest.json'), raw, { flag: 'wx', flush: true });
        await fs.writeFile(path.join(dir, 'manifest.sig'), signature, { flag: 'wx', flush: true });
        const output = await fs.open(path.join(dir, MODEL_FILE), 'wx');
        try {
          await modelBytes(path.join(stagingDir, MODEL_FILE), manifest, signal, output, progress);
          await output.sync();
        } finally { await output.close(); }
        const result = await this.verified(slot, signal);
        const obsolete = [old?.active, old?.previous].filter((ref): ref is string => !!ref && ref !== previous);
        // Never activate an update that requires removing unexpected files or following links.
        for (const ref of obsolete) await this.ownedFiles(ref);
        await this.commit({ active: slot, previous }, signal);
        committed = true;
        for (const ref of obsolete) {
          try { await this.discard(ref); }
          catch { throw Error('package_activated_cleanup_pending'); }
        }
        return result;
      } finally { if (!committed) await this.discard(slot); }
    });
  }
  async rollback(signal?: AbortSignal) {
    return this.exclusive(async () => {
      signal?.throwIfAborted();
      const p = await this.pointer();
      requireValid(p?.previous, 'no_rollback');
      const restored = await this.verified(p.previous, signal);
      await this.commit({ active: p.previous, previous: p.active }, signal);
      return restored;
    });
  }
  async remove(signal?: AbortSignal) {
    return this.exclusive(async () => {
      signal?.throwIfAborted();
      const p = await this.pointer();
      if (!p) return;
      const slots = p.previous ? [p.active, p.previous] : [p.active];
      for (const slot of slots) await this.ownedFiles(slot);
      signal?.throwIfAborted();
      // Keep the pointer until removal completes, so an interrupted cleanup remains retryable.
      for (const slot of slots) await this.discard(slot);
      await fs.unlink(path.join(this.root, 'active.json'));
    });
  }
}
