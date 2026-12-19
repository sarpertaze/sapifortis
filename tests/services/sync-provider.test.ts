import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createKey, seal, unseal, vaultId } from '../../src/main/services/sync-crypto';
import { folderStore } from '../../src/main/services/sync-provider';

const key = createKey();
const name = `sf1-${vaultId(key)}-11111111-2222-3333-4444-555555555555-bookmarks.bin`;
const payload = (content: string) => seal(key, name, { content });
const signal = new AbortController().signal;
async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'sapifortis-folder-test-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('sapifortis-folder-test-'));
    await rm(root, { recursive: true, force: true });
  });
  const folder = path.join(root, 'Kasa örnek');
  await mkdir(folder);
  return { root, folder, store:folderStore(folder, signal), filename:path.join(folder,name) };
}

test('local folder accepts only explicit encrypted transfers and retains unrelated files', async t => {
  const { store, folder, filename } = await fixture(t);
  assert.equal(await store.identity(), 'folder-v1');
  const sentinel = path.join(folder,'unrelated.txt');
  await writeFile(sentinel,'retained');
  const data = payload('synthetic-only');
  const first = await store.write(name,data);
  assert.equal((await readFile(filename)).includes('synthetic-only'),false);
  const second = folderStore(folder,signal);
  assert.deepEqual(await second.list(), [first]);
  assert.deepEqual(unseal(key,name,await second.read(first)), {content:'synthetic-only'});
  const updated = await second.write(name,payload('changed'),first);
  assert.notEqual(updated.version,first.version);
  assert.deepEqual(await store.list(), [updated]);
  assert.equal(await readFile(sentinel,'utf8'),'retained');
  await assert.rejects(store.read(first),{code:'changed'});
  await assert.rejects(store.write(name,data,first),{code:'changed'});
  await assert.rejects(store.write(name,data),{code:'changed'});
  assert.deepEqual(unseal(key,name,await store.read(updated)), {content:'changed'});
  assert.deepEqual((await readdir(folder)).sort(),[name,'unrelated.txt'].sort());
});

test('conflicting desktop-client copies block merging', async t => {
  const {folder,store} = await fixture(t);
  await store.write(name,payload('one'));
  await writeFile(path.join(folder,name.replace('.bin','-PC2.bin')),payload('two'));
  await assert.rejects(store.list(),{code:'conflict'});
});

test('rejects traversal, alternate data streams, root drives, non-regular files and hard links', async t => {
  const {folder,root,store,filename} = await fixture(t);
  assert.throws(() => folderStore(path.parse(folder).root,signal),{code:'invalid'});
  assert.throws(() => folderStore('relative',signal),{code:'invalid'});
  if (process.platform === 'win32') assert.throws(() => folderStore('\\\\server\\share\\cloud',signal),{code:'invalid'});
  for (const invalid of ['../'+name, name+':stream', 'sf1-..\\file.bin', 'other.bin', 'x/'+name]) {
    await assert.rejects(store.write(invalid,payload('invalid')),{code:'invalid'});
  }
  await mkdir(filename);
  await assert.rejects(store.list(),{code:'invalid'});
  const linked = path.join(root,'linked');
  await mkdir(linked);
  const source = path.join(root,'elsewhere');
  await writeFile(source,payload('outside'));
  await link(source,path.join(linked,name));
  await assert.rejects(folderStore(linked,signal).list(),{code:'invalid'});
});

test('junctions and directory replacement are refused', async t => {
  const {folder,root,store} = await fixture(t);
  await store.identity();
  const alias = path.join(root,'alias');
  await symlink(folder,alias,process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(folderStore(alias,signal).list(),{code:'invalid'});
  await rename(folder, path.join(root,'other'));
  await mkdir(folder);
  await assert.rejects(store.list(), {code:'changed'});
});

test('an aborted operation, oversized payload or plaintext cannot publish data', async t => {
  const {folder,store,filename} = await fixture(t);
  const controller = new AbortController();
  const stopped = folderStore(folder,controller.signal);
  controller.abort();
  await assert.rejects(stopped.write(name,payload('cancelled')),{code:'cancelled'});
  await assert.rejects(store.write(name,Buffer.from('plain'.repeat(32))),{code:'invalid'});
  await assert.rejects(store.write(name,Buffer.alloc(16 * 1024 * 1024 + 1)),{code:'invalid'});
  assert.deepEqual(await readdir(folder),[]);
  await writeFile(filename,Buffer.from('partial'));
  await truncate(filename,16 * 1024 * 1024 + 1);
  await assert.rejects(store.list(),{code:'invalid'});
});

test('two simultaneous manual updates cannot silently replace the same version', async t => {
  const {folder,store} = await fixture(t);
  const first = await store.write(name,payload('initial'));
  const second = folderStore(folder,signal);
  const results = await Promise.allSettled([
    store.write(name,payload('a'),first), second.write(name,payload('b'),first),
  ]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length,1);
  assert.equal(results.filter(item => item.status === 'rejected' && item.reason.code === 'changed').length,1);
  assert.deepEqual(await readdir(folder),[name]);
});
