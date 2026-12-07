import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import manifest from '../src/main/bergamot-artifacts.json';
import { AssetError } from '../src/main/asset-transfer';
import { TranslationPairStore } from '../src/main/translation-pair-store';

test('optional translation assets are inactive by default and tampered bytes never activate', async () => {
  const parent = path.resolve(tmpdir());
  const directory = path.resolve(await mkdtemp(path.join(parent, 'sapifortis-test-translation-')));
  assert.equal(path.dirname(directory).toLowerCase(), parent.toLowerCase());
  assert.match(path.basename(directory), /^sapifortis-test-translation-[a-z\d-]+$/iu);
  const asset = manifest.pairs['en-sv'].model;
  let requests = 0;
  const store = new TranslationPairStore(directory, async (url) => {
    requests++;
    assert.equal(url.href, asset.url);
    return new Response(new Uint8Array(asset.packedBytes), { headers: { 'content-length': String(asset.packedBytes) } });
  }, () => 0, () => {});
  try {
    await store.inspect();
    assert.equal(requests, 0);
    assert.ok(store.status().every((pair) => pair.state === 'not-installed'));
    await assert.rejects(store.install('en-sv', new AbortController().signal), /integrity check/u);
    assert.equal(requests, 1);
    assert.equal(store.status().find(({ id }) => id === 'en-sv')?.state, 'not-installed');
    assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 }); }
});

test('Mozilla Remote Settings downloads use the restricted system transport and still verify the artifact', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'sapifortis-test-translation-system-'));
  const asset = manifest.pairs['en-de'].model;
  let requests = 0;
  const store = new TranslationPairStore(directory, async () => {
    assert.fail('Mozilla Remote Settings attachments must not use Chromium');
  }, () => 0, () => {}, undefined, async (url, request) => {
    requests++;
    assert.equal(url.href, asset.url);
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'manual');
    return new Response(new Uint8Array(asset.packedBytes), { headers: { 'content-length': String(asset.packedBytes) } });
  });
  try {
    await assert.rejects(store.install('en-de', new AbortController().signal), /integrity check/u);
    assert.equal(requests, 1);
    assert.equal(store.status().find(({ id }) => id === 'en-de')?.state, 'not-installed');
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 }); }
});

test('HTTP 406 preserves its response code and leaves the translation pair uninstalled', async () => {
  const parent = path.resolve(tmpdir());
  const directory = await mkdtemp(path.join(parent, 'sapifortis-test-translation-http-'));
  assert.equal(path.dirname(directory).toLowerCase(), parent.toLowerCase());
  const store = new TranslationPairStore(directory, async () => {
    assert.fail('The Mozilla attachment must use the system transport');
  }, () => 0, () => {}, undefined, async () => new Response(null, { status: 406 }));
  try {
    await assert.rejects(store.install('en-de', new AbortController().signal), error => error instanceof AssetError && error.httpStatus === 406);
    assert.equal(store.status().find(pair => pair.id === 'en-de')?.state, 'not-installed');
    assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 }); }
});
