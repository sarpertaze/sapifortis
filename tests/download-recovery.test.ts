import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { DownloadRecovery } from '../src/main/download-recovery';
import type { AssetFetch } from '../src/main/asset-transfer';

const received = 512 * 1024;
const full = received * 2;
const url = new URL('https://example.test/files/restart.bin');
const sourceHeaders = { 'Cache-Control': 'public, max-age=60', ETag: '"original"', 'Accept-Ranges': 'bytes' };

async function fixture(t: TestContext, fetch: AssetFetch) {
  const temp = await mkdtemp(join(tmpdir(), 'sapifortis-recovery-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const profile = join(temp, 'profile');
  const folder = join(temp, 'save');
  const staging = join(profile, 'download-recovery');
  await Promise.all([mkdir(folder), mkdir(profile)]);
  const recovery = new DownloadRecovery(staging, { localDrive: () => true, ordinaryPathEntry: () => true,
    quarantineDownload: async () => undefined, protectDownloadSource: async bytes => Buffer.from(bytes) }, fetch);
  const target = { id: '9b2d2d35-f0ed-4ba0-899a-13db059f04ae', profile: 'shared', path: join(folder, 'test.bin') };
  return { recovery, target, prefixPath: join(staging, target.id, 'prefix.part') };
}

function interruptedResponse() {
  return new Response(new Uint8Array(received), { headers: { ...sourceHeaders, 'Content-Length': String(full) } });
}

test('restart refuses a changed validator and profile mismatch before saving', async t => {
  const calls: RequestInit[] = [];
  const { recovery, target } = await fixture(t, async (_url, options) => {
    calls.push(options);
    if (calls.length === 1) return interruptedResponse();
    return new Response(new Uint8Array(received), { status: 206, headers: { ...sourceHeaders, ETag: '"changed"',
      'Content-Length': String(received), 'Content-Range': `bytes ${received}-${full - 1}/${full}` } });
  });
  const signal = AbortSignal.timeout(5_000);
  await assert.rejects(recovery.start(target, url, 0, signal, () => undefined), /ended before completion/);
  assert.equal((await recovery.inspect(target))?.received, received);
  assert.equal(await recovery.inspect({ ...target, profile: 'other' }), undefined);
  await assert.rejects(recovery.resume(target, signal, () => undefined), /changed the file/);
  assert.deepEqual(calls.map(request => [request.method, request.credentials, request.redirect]), [
    ['GET', 'omit', 'manual'], ['GET', 'omit', 'manual'],
  ]);
  assert.equal(new Headers(calls[1].headers).get('range'), `bytes=${received}-`);
  assert.equal(new Headers(calls[1].headers).get('if-range'), '"original"');
  await assert.rejects(lstat(target.path), { code: 'ENOENT' });
});

test('restart refuses a tampered prefix and preserves an existing destination', async t => {
  let calls = 0;
  const { recovery, target, prefixPath } = await fixture(t, async () => { calls++; return interruptedResponse(); });
  const signal = AbortSignal.timeout(5_000);
  await assert.rejects(recovery.start(target, url, 0, signal, () => undefined), /ended before completion/);
  const partial = await open(prefixPath, 'r+');
  try { await partial.write(Buffer.from([123]), 0, 1, 0); } finally { await partial.close(); }
  await assert.rejects(recovery.resume(target, signal, () => undefined), /failed verification/);
  await writeFile(target.path, 'existing user file');
  await assert.rejects(recovery.resume(target, signal, () => undefined), /already exists/);
  assert.equal(await readFile(target.path, 'utf8'), 'existing user file');
  assert.equal(calls, 1);
});
