import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { PackageStore, MODEL_FILE, type Manifest } from '../../src/main/bilgeulak/packages';

const sha = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');
async function fixture(t: TestContext) {
  const temp = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'bilgeulak-packages-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true, maxRetries: 4 }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const pins: string[] = [];
  const root = path.join(temp, 'bilgeulak-v1');
  const pointer = path.join(root, 'active.json');
  const store = () => new PackageStore(temp, { publicKeyPem, manifestSha256: pins });
  // Synthetic header and data only. This is a storage integrity test, never a loadable model.
  async function stage(revision: number, fields: Record<string, unknown> = {}, header = 'GGUF') {
    const dir = await fs.mkdtemp(path.join(temp, 'input-'));
    const bytes = Buffer.alloc(600_000, revision);
    bytes.write(header);
    bytes.writeUInt32LE(3, 4);
    bytes.writeBigUInt64LE(1n, 8);
    bytes.writeBigUInt64LE(1n, 16);
    const manifest: Manifest = {
      id: 'bilgeulak-v1', version: '1.0', revision, quantization: 'Q4_K_M', license: 'test-only',
      bytes: bytes.length, sha256: sha(bytes), checkpointSha256: sha('test-checkpoint'),
      tokenizerSha256: sha('test-tokenizer'), chatFormatSha256: sha('test-format'), ...fields,
    };
    const raw = Buffer.from(JSON.stringify(manifest));
    await fs.writeFile(path.join(dir, MODEL_FILE), bytes);
    await fs.writeFile(path.join(dir, 'manifest.json'), raw);
    await fs.writeFile(path.join(dir, 'manifest.sig'), sign(null, raw, privateKey));
    pins.push(sha(raw));
    return dir;
  }
  return { temp, root, pointer, store, stage };
}

test('signed, pinned package activation, restart, upgrade, rollback and scoped removal', async t => {
  const { temp, root, stage, store } = await fixture(t);
  const first = await stage(1), second = await stage(2), third = await stage(3);
  const ambient = path.join(temp, 'old-nano.gguf');
  await fs.writeFile(ambient, 'preserved');
  const manager = store();
  assert.equal(await manager.active(), undefined);
  const p = await manager.install(first);
  assert.deepEqual(await store().active(), p);
  await assert.rejects(manager.rollback(), /no_rollback/);
  const next = await manager.install(second);
  assert.notEqual(next.model, p.model);
  await assert.rejects(manager.install(first), /older_revision/);
  assert.deepEqual(await manager.active(), next);
  assert.deepEqual(await manager.rollback(), p);
  assert.deepEqual(await manager.rollback(), next);
  const final = await manager.install(third);
  assert.equal(final.manifest.revision, 3);
  assert.deepEqual((await fs.readdir(root)).sort(), ['active.json', path.basename(path.dirname(final.model)),
    path.basename(path.dirname(next.model))].sort());
  await manager.remove();
  await manager.remove();
  assert.equal(await manager.active(), undefined);
  assert.deepEqual(await fs.readdir(root), []);
  assert.equal(await fs.readFile(ambient, 'utf8'), 'preserved');
  assert.equal((await fs.stat(path.join(first, MODEL_FILE))).size, 600_000);
});

test('disabled by default, and both manifest pin and publisher signature are required', async t => {
  const { temp, stage, store } = await fixture(t);
  const untrusted = store();
  const dir = await stage(1);
  const off = new PackageStore(temp);
  assert.equal(await off.active(), undefined);
  await assert.rejects(off.install(dir), /model_unavailable/);
  await assert.rejects(untrusted.install(dir), /unpinned_manifest/);
  await fs.writeFile(path.join(dir, 'manifest.sig'), Buffer.alloc(64));
  await assert.rejects(store().install(dir), /invalid_signature/);
  await fs.appendFile(path.join(dir, 'manifest.json'), '\n');
  await assert.rejects(store().install(dir), /unpinned_manifest/);
});

test('bounded signed metadata and model validation reject unsafe or incompatible candidates', async t => {
  const { stage, store } = await fixture(t);
  for (const fields of [{ id: 'nano' }, { version: '2.0' }, { permissions: ['read'] }, { path: '../x.gguf' },
    { bytes: 600_001 }, { bytes: 599_999 }, { bytes: 2 ** 30 }, { sha256: sha('wrong') }, { quantization: 'auto' },
    { license: '' }, { checkpointSha256: null }]) {
    const dir = await stage(2, fields);
    await assert.rejects(store().install(dir), /invalid_(package|digest|size)/);
    assert.equal(await store().active(), undefined);
  }
  const wrongMagic = await stage(3, {}, 'NOPE');
  await assert.rejects(store().install(wrongMagic), /invalid_gguf/);
  const extra = await stage(2);
  await fs.writeFile(path.join(extra, 'extra.exe'), 'x');
  await assert.rejects(store().install(extra), /unexpected_files/);
});

test('canceled stream and concurrent operations never alter the prior active package', async t => {
  const { root, stage, store } = await fixture(t);
  const one = await stage(1), two = await stage(2);
  const manager = store();
  const initial = await manager.install(one);
  const abort = new AbortController();
  let bytes = 0;
  const install = manager.install(two, abort.signal, n => { bytes = n; abort.abort(); });
  await assert.rejects(store().remove(), /package_busy/);
  await assert.rejects(install, { name: 'AbortError' });
  assert.ok(bytes > 0 && bytes < initial.manifest.bytes);
  assert.deepEqual(await manager.active(), initial);
  assert.equal((await fs.readdir(root)).length, 2);
  await assert.rejects(manager.remove(abort.signal), { name: 'AbortError' });
  assert.deepEqual(await manager.active(), initial);
});

test('disk reserve check and interrupted pointer swap preserve the last verified revision', async t => {
  const { root, stage, store } = await fixture(t);
  const one = await stage(1), two = await stage(2);
  const manager = store();
  const initial = await manager.install(one);
  const space = t.mock.method(fs, 'statfs', async () => ({ bavail: 1n, bsize: 512n }));
  await assert.rejects(manager.install(two), /insufficient_space/);
  space.mock.restore();
  const fail = t.mock.method(fs, 'rename', async () => { throw Error('simulated_interruption'); });
  await assert.rejects(manager.install(two), /simulated_interruption/);
  fail.mock.restore();
  assert.deepEqual(await store().active(), initial);
  assert.equal((await fs.readdir(root)).length, 2);
});

test('modified GGUF cannot be loaded or restored, rollback from a damaged active works', async t => {
  const { stage, store } = await fixture(t);
  const one = await stage(1), two = await stage(2);
  const manager = store();
  const fallback = await manager.install(one);
  const current = await manager.install(two);
  await fs.writeFile(current.model, Buffer.alloc(current.manifest.bytes));
  await assert.rejects(manager.active(), /invalid_digest/);
  assert.deepEqual(await manager.rollback(), fallback);
  await assert.rejects(manager.rollback(), /invalid_digest/);
  assert.deepEqual(await manager.active(), fallback);
  const repaired = await manager.install(two);
  assert.equal(repaired.manifest.revision, 2);
});

test('linked staging, tampered pointer and unexpected installed files cannot route reads or removal elsewhere', async t => {
  const { temp, stage, pointer, store } = await fixture(t);
  const one = await stage(1);
  const linked = path.join(temp, 'redirect');
  await fs.symlink(one, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(store().install(linked), /unsafe_path/);
  const manager = store();
  const good = await manager.install(one);
  const pointerBytes = await fs.readFile(pointer);
  await fs.writeFile(pointer, JSON.stringify({ active: '../input' }));
  await assert.rejects(manager.active(), /unsafe_path/);
  await assert.rejects(manager.remove(), /unsafe_path/);
  await fs.writeFile(pointer, pointerBytes);
  const note = path.join(path.dirname(good.model), 'keep.txt');
  await fs.writeFile(note, 'untouched');
  await assert.rejects(manager.remove(), /unexpected_files/);
  await assert.rejects(manager.install(one), /unexpected_files/);
  assert.equal(await fs.readFile(note, 'utf8'), 'untouched');
  assert.deepEqual(await fs.readFile(pointer), pointerBytes);
  await fs.link(path.join(one, MODEL_FILE), path.join(temp, 'other-link'));
  await assert.rejects(manager.install(one), /unsafe_path/);
});

test('partial removal keeps the pointer until the remaining owned files are gone', async t => {
  const { stage, root, pointer, store } = await fixture(t);
  const one = await stage(1), two = await stage(2);
  const manager = store();
  await manager.install(one);
  await manager.install(two);
  const actual = fs.unlink;
  let count = 0;
  const blocked = t.mock.method(fs, 'unlink', async (file: string) => {
    if (++count === 5) throw Error('simulated_file_in_use');
    await actual(file);
  });
  await assert.rejects(manager.remove(), /simulated_file_in_use/);
  blocked.mock.restore();
  assert.ok((await fs.lstat(pointer)).isFile());
  await store().remove();
  assert.deepEqual(await fs.readdir(root), []);
});
