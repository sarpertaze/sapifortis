import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalAiEngine } from '../src/main/ai/engine';
import { LocalModelStore } from '../src/main/ai/models';
import { artifactUrl, modelRegistry } from '../src/main/ai/registry';

test('model scan distinguishes invalid, paused and missing files without requesting a download', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-model-scan-'));
  const store = new LocalModelStore(directory, () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network call.'); });
  t.after(async () => { await store.remove('nano'); await store.remove('light'); await rmdir(directory); });
  await writeFile(store.path('nano'), 'invalid');
  await writeFile(join(directory, `light-${modelRegistry.light.sha256}.part`), 'GGUF');

  await store.initialize();
  assert.equal(store.state('nano'), 'corrupted');
  assert.equal(store.state('light'), 'paused');
  assert.equal(store.state('medium'), 'not-installed');
  assert.equal(store.state('pro'), 'not-installed');
  assert.equal(store.list().find(model => model.id === 'light')?.receivedBytes, 4);
  assert.equal(fetch.mock.callCount(), 0);
  await store.remove('nano');
  await assert.rejects(stat(store.path('nano')), { code: 'ENOENT' });
});

test('model downloads reject unapproved redirect destinations and never register the artifact', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-model-redirect-'));
  const store = new LocalModelStore(directory, () => {});
  t.after(async () => { await store.remove('nano'); await rmdir(directory); });
  const fetch = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.href, artifactUrl('nano').href);
    return new Response(null, { status: 302, headers: { Location: 'https://models.invalid/smollm2.gguf' } });
  });

  await assert.rejects(store.install('nano'), /unapproved destination/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(store.state('nano'), 'failed');
  await assert.rejects(stat(store.path('nano')), { code: 'ENOENT' });
});

test('a previous Pro file keeps its original path and is never accepted as current Pro', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-previous-pro-'));
  const oldFilename = 'pro-57a1085840f497d764a7fc5d346922dbde961efb54cc792ea81d694fd846a1d8.gguf';
  const oldPath = join(directory, oldFilename);
  const store = new LocalModelStore(directory, () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network call.'); });
  t.after(async () => { await unlink(oldPath); await rmdir(directory); });

  const emptyStore = new LocalModelStore(directory, () => {});
  await emptyStore.initialize();
  assert.equal(emptyStore.artifact('legacy-pro'), undefined);
  await writeFile(oldPath, 'GGUF invalid fixture');
  await store.initialize();
  assert.equal(store.artifact('legacy-pro')?.title, 'Qwen3.5-2B (Previous Pro)');
  assert.equal(store.path('legacy-pro'), oldPath);
  assert.notEqual(store.path('pro'), oldPath);
  assert.equal(store.state('legacy-pro'), 'corrupted');
  assert.equal(store.state('pro'), 'not-installed');
  await assert.rejects(store.install('legacy-pro'), /cannot be downloaded/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(await readFile(oldPath, 'utf8'), 'GGUF invalid fixture');
});

test('the Qwen Light download and the previous Apertus file have distinct model identities', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-previous-light-'));
  const oldPath = join(directory, 'light-d4b9a894a585f1095e7de83e80e8f28b96c5abc514b91cf5ef9205f619d68cf2.gguf');
  t.after(async () => { await unlink(oldPath); await rmdir(directory); });
  const store = new LocalModelStore(directory, () => {});
  await writeFile(oldPath, 'GGUF invalid fixture');
  await store.initialize();
  assert.equal(store.path('legacy-apertus'), oldPath);
  assert.equal(store.state('legacy-apertus'), 'corrupted');
  assert.equal(store.state('light'), 'not-installed');
  assert.notEqual(store.path('light'), oldPath);
  assert.match(artifactUrl('light').pathname, /unsloth\/Qwen3\.5-0\.8B-GGUF\/.+\/Qwen3\.5-0\.8B-Q4_K_M\.gguf$/u);
  assert.equal(await readFile(oldPath, 'utf8'), 'GGUF invalid fixture');
});

test('disabling AI cancels an install that is waiting for initial storage discovery', {
  skip: process.platform !== 'win32' || process.arch !== 'x64',
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-model-disable-'));
  const workerPath = join(directory, 'worker.exe');
  await writeFile(workerPath, '');
  const engine = new LocalAiEngine({ modelsDir: directory, workerPath, onChange() {} });
  t.after(async () => { engine.dispose(); await unlink(workerPath); await rmdir(directory); });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network call.'); });

  const install = engine.install('nano');
  engine.cancelAllDownloads();
  await install;
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(engine.status().models[0].state, 'not-installed');
});
