import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { assetResumeFile, transferAsset, type AssetTransfer } from '../src/main/asset-transfer';
import { inspectCommunityRepository, searchModelCatalog } from '../src/main/ai/catalog';
import { LocalModelStore } from '../src/main/ai/models';

async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'sapifortis-hub-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('legacy and new role identities remain independent and legacy bytes survive repeated scans', async t => {
  const root = await directory(t);
  const oldFile = join(root, 'advanced.gguf');
  const oldData = Buffer.from('legacy model data with a deliberately wrong digest');
  const previousFiles = [
    ['light', 'legacy-falcon', join(root, 'light-70c9d6393e0611a3f8f566f88806bb508ee758a75ab9143ca97488c29783788c.gguf')],
    ['medium', 'legacy-gemma-1b', join(root, 'medium-8ccc5cd1f1b3602548715ae25a66ed73fd5dc68a210412eea643eb20eb75a135.gguf')],
  ] as const;
  await Promise.all([oldFile, ...previousFiles.map(([, , file]) => file)].map(file => writeFile(file, oldData)));
  for (let attempt = 0; attempt < 2; attempt++) {
    const store = new LocalModelStore(root, () => {});
    await store.initialize();
    assert.equal(store.state('medium'), 'not-installed');
    assert.equal(store.state('legacy-advanced'), 'corrupted');
    assert.equal(store.artifact('legacy-advanced')?.upstream, 'Qwen/Qwen3.5-0.8B');
    assert.equal(store.artifact('light')?.upstream, 'Qwen/Qwen3.5-0.8B');
    assert.equal(store.artifact('light')?.quantization, 'Q4_K_M');
    assert.equal(store.artifact('medium')?.upstream, 'Qwen/Qwen3.5-2B');
    assert.equal(store.artifact('medium')?.quantization, 'Q5_K_S');
    assert.equal(store.path('legacy-advanced'), oldFile);
    assert.notEqual(store.path('medium'), oldFile);
    assert.deepEqual(await readFile(oldFile), oldData);
    for (const [tier, legacyId, file] of previousFiles) {
      assert.equal(store.state(tier), 'not-installed');
      assert.equal(store.state(legacyId), 'corrupted');
      assert.equal(store.path(legacyId), file);
      assert.notEqual(store.path(tier), file);
      assert.deepEqual(await readFile(file), oldData);
    }
  }
});

test('asset transfer uses an exact strong validator, rejects changed 206, and can restart safely', async t => {
  const root = await directory(t);
  const partial = join(root, 'model.part');
  const chunks = Buffer.from('1234567890');
  const options: Omit<AssetTransfer, 'fetch'> = {
    url: new URL('https://huggingface.co/example/model'), hosts: new Set(['huggingface.co']),
    artifactId: 'immutable-root', expectedBytes: chunks.length, partial, route: 'system-single-stream',
    limitKiB: 0, signal: new AbortController().signal, progress() {},
  };
  const stage = async () => {
    await writeFile(partial, chunks.subarray(0, 4));
    await writeFile(assetResumeFile(partial), JSON.stringify({ artifactId: options.artifactId, validator: '"stable"' }));
  };
  await stage();
  await transferAsset({ ...options, fetch: async (_target, request) => {
    assert.equal(new Headers(request.headers).get('range'), 'bytes=4-');
    assert.equal(new Headers(request.headers).get('if-range'), '"stable"');
    return new Response(chunks.subarray(4), { status: 206,
      headers: { ETag: '"stable"', 'Content-Range': 'bytes 4-9/10', 'Content-Length': '6' } });
  } });
  assert.deepEqual(await readFile(partial), chunks);
  await stage();
  await assert.rejects(transferAsset({ ...options, fetch: async () => new Response(chunks.subarray(4), {
    status: 206, headers: { ETag: '"changed"', 'Content-Range': 'bytes 4-9/10' },
  }) }), /unexpected download representation/);
  assert.deepEqual(await readFile(partial), chunks.subarray(0, 4));
  await transferAsset({ ...options, fetch: async (_target, request) => {
    assert.equal(new Headers(request.headers).get('range'), null);
    assert.equal(request.credentials, 'omit');
    return new Response(chunks, { status: 200, headers: { ETag: '"changed"', 'Content-Length': '10' } });
  } });
  assert.deepEqual(await readFile(partial), chunks);
});

test('public catalog omits local credentials, limits cursor scope and pins community artifact metadata', async () => {
  const repository = 'fixture/example-GGUF';
  const sha = 'a'.repeat(40);
  const digest = 'b'.repeat(64);
  const catalog = await searchModelCatalog('example-precise', undefined, undefined, async (url, request) => {
    assert.equal(url.hostname, 'huggingface.co');
    assert.equal(url.searchParams.get('filter'), 'gguf');
    assert.equal(request.credentials, 'omit');
    return new Response(JSON.stringify([{ id: repository, downloads: 8, tags: ['license:apache-2.0'] }]), {
      headers: { 'Content-Type': 'application/json', Link: '<https://example.invalid/api/models?cursor=bad>; rel="next"' },
    });
  });
  assert.deepEqual(catalog.models.map(model => model.repository), [repository]);
  assert.equal(catalog.nextCursor, undefined);
  const artifact = await inspectCommunityRepository(`https://huggingface.co/${repository}`, async (url) => {
    assert.equal(url.searchParams.get('blobs'), 'true');
    return new Response(JSON.stringify({
      id: repository, sha, private: false, gated: false, cardData: { license: 'apache-2.0' },
      siblings: [{ rfilename: 'model-Q4_K_M.gguf', size: 1_024, lfs: { size: 1_024, sha256: digest } }],
    }), { headers: { 'Content-Type': 'application/json' } });
  });
  assert.equal(artifact.artifactId, `hf:${repository}@${sha}/model-Q4_K_M.gguf#${digest}`);
  assert.equal(artifact.chatFormat, undefined);
  await assert.rejects(inspectCommunityRepository('https://huggingface.co@bad.invalid/fixture/example'), /public HTTPS/);
});

const u32 = (number: number) => { const buffer = Buffer.alloc(4); buffer.writeUInt32LE(number); return buffer; };
const u64 = (number: number) => { const buffer = Buffer.alloc(8); buffer.writeBigUInt64LE(BigInt(number)); return buffer; };
const str = (value: string) => { const raw = Buffer.from(value); return Buffer.concat([u64(raw.length), raw]); };

function syntheticGguf(architecture = 'llama'): Buffer {
  const fields = [
    str('general.architecture'), u32(8), str(architecture),
    str('tokenizer.chat_template'), u32(8), str('<|im_start|>user<|im_end|>'),
  ];
  const header = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(1), u64(2),
    ...fields, str('fixture.weight'), u32(1), u64(1), u32(0), u64(0)]);
  return Buffer.concat([header, Buffer.alloc((32 - header.length % 32) % 32 + 4)]);
}

test('local import rejects truncation and unsupported formats, verifies managed bytes after restart, and removes only its copy', async t => {
  const root = await directory(t);
  const source = join(root, 'source.gguf');
  const models = join(root, 'models');
  const store = new LocalModelStore(models, () => {});
  const good = syntheticGguf();
  await writeFile(source, good.subarray(0, good.length - 1));
  await assert.rejects(store.importFile(source), /truncated or overlapping/);
  await writeFile(source, syntheticGguf('unknown'));
  await assert.rejects(store.importFile(source), /has not been qualified/);
  await writeFile(source, good);
  const id = await store.importFile(source);
  const hash = createHash('sha256').update(good).digest('hex');
  assert.equal(id, `local-${hash}`);
  assert.equal(await store.importFile(source), id);
  const restarted = new LocalModelStore(models, () => {});
  await restarted.initialize();
  assert.equal(restarted.state(id), 'installed');
  assert.equal(restarted.artifact(id)?.chatFormat, 'chatml');
  assert.equal(restarted.artifact(id)?.integrity, 'local-fingerprint');
  await restarted.verify(id);
  await restarted.remove(id);
  assert.equal(restarted.state(id), undefined);
  assert.deepEqual(await readFile(source), good);
});

test('community update stages a new immutable file, preserves the old revision on failure, and repairs a corrupted copy', async t => {
  const root = await directory(t);
  const repository = 'fixture/versioned-GGUF';
  const file = 'model-Q4_K_M.gguf';
  const original = syntheticGguf();
  const updated = Buffer.from(original);
  updated[updated.length - 2] = 1;
  const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
  const oldHash = sha256(original);
  const newHash = sha256(updated);
  const oldRevision = 'a'.repeat(40);
  const newRevision = 'b'.repeat(40);
  let latest = oldRevision;
  let availableBytes = original;
  let serveCorrupt = false;
  const options = { fetch: async (url: URL) => {
    if (url.pathname.startsWith('/api/models/')) {
      return new Response(JSON.stringify({
        id: repository, sha: latest, private: false, gated: false, cardData: { license: 'apache-2.0' },
        siblings: [{ rfilename: file, size: availableBytes.length, lfs: { size: availableBytes.length, sha256: sha256(availableBytes) } }],
      }), { headers: { 'Content-Type': 'application/json' } });
    }
    const payload = !serveCorrupt && url.pathname.includes(newRevision) ? updated : original;
    return new Response(new Uint8Array(payload), { status: 200, headers: { ETag: `"${sha256(payload)}"` } });
  } };
  const store = new LocalModelStore(root, () => {}, options);
  const first = await store.prepareCommunity(`https://huggingface.co/${repository}`);
  await store.install(first.id);
  assert.equal(store.artifact(first.id)?.sha256, oldHash);
  assert.deepEqual(await store.checkForUpdate(first.id), { available: false });

  latest = newRevision;
  availableBytes = updated;
  const { candidate } = await store.checkForUpdate(first.id);
  assert.ok(candidate);
  assert.equal(candidate.artifact.sha256, newHash);
  assert.equal(candidate.artifact.revision, newRevision);
  assert.equal(store.list().find(model => model.id === first.id)?.updateAvailable?.id, candidate.id);
  await assert.rejects(store.stageUpdate(first.id, first.artifact.artifactId), /current model update/);
  const successor = await store.stageUpdate(first.id, candidate.artifact.artifactId);
  serveCorrupt = true;
  await assert.rejects(store.install(successor), /SHA-256 verification/);
  assert.equal(store.completeUpdate(first.id, successor), false);
  assert.equal(store.state(first.id), 'installed');
  assert.deepEqual(await readFile(store.path(first.id)), original);
  assert.equal(store.state(successor), 'corrupted');

  serveCorrupt = false;
  await store.install(successor);
  assert.equal(store.completeUpdate(first.id, successor), true);
  assert.equal(store.pendingUpdate(first.id), undefined);
  assert.equal(store.artifact(successor)?.sha256, newHash);
  await writeFile(store.path(successor), original);
  await assert.rejects(store.verify(successor), /SHA-256 verification/);
  assert.equal(store.state(successor), 'corrupted');
  await store.install(successor);
  await store.verify(successor);
  assert.notEqual(store.path(first.id), store.path(successor));
  const reopened = new LocalModelStore(root, () => {}, options);
  await reopened.initialize();
  assert.equal(reopened.state(first.id), 'installed');
  assert.equal(reopened.state(successor), 'installed');
  await reopened.remove(successor);
  assert.equal(reopened.state(successor), undefined);
  assert.deepEqual(await readFile(reopened.path(first.id)), original);
});

test('a paused model survives reopening and resumes only the exact validated byte range', async t => {
  const root = await directory(t);
  const bytes = syntheticGguf();
  const digest = createHash('sha256').update(bytes).digest('hex');
  const cut = 64;
  const revision = 'c'.repeat(40);
  const validator = '"restart-representation"';
  const repository = 'fixture/restart-GGUF';
  const requests: (string | null)[] = [];
  const options = { fetch: async (url: URL, init: RequestInit) => {
    if (url.pathname.startsWith('/api/models/')) {
      return new Response(JSON.stringify({ id: repository, sha: revision, private: false, gated: false, cardData: { license: 'apache-2.0' },
        siblings: [{ rfilename: 'model-Q4_K_M.gguf', size: bytes.length, lfs: { size: bytes.length, sha256: digest } }] }),
      { headers: { 'Content-Type': 'application/json' } });
    }
    const headers = new Headers(init.headers);
    requests.push(headers.get('range'));
    if (headers.has('range')) {
      assert.equal(headers.get('range'), `bytes=${cut}-`);
      assert.equal(headers.get('if-range'), validator);
      return new Response(new Uint8Array(bytes.subarray(cut)), { status: 206, headers: {
        ETag: validator, 'Content-Length': String(bytes.length - cut), 'Content-Range': `bytes ${cut}-${bytes.length - 1}/${bytes.length}`,
      } });
    }
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(bytes.subarray(0, cut))); },
    });
    return new Response(body, { status: 200, headers: { ETag: validator, 'Content-Length': String(bytes.length) } });
  } };
  const modelId = `community-${digest}` as const;
  const before = new LocalModelStore(root, () => {
    if (before.list().find(model => model.id === modelId)?.receivedBytes === cut) before.cancelDownload(modelId);
  }, options);
  assert.equal((await before.prepareCommunity(`https://huggingface.co/${repository}`)).id, modelId);
  await before.install(modelId);
  assert.equal(before.state(modelId), 'paused');

  const restarted = new LocalModelStore(root, () => {}, options);
  await restarted.initialize();
  assert.equal(restarted.state(modelId), 'paused');
  assert.equal(restarted.list().find(model => model.id === modelId)?.receivedBytes, cut);
  assert.deepEqual(requests, [null]);
  await restarted.install(modelId);
  assert.equal(restarted.state(modelId), 'installed');
  assert.deepEqual(await readFile(restarted.path(modelId)), bytes);
  assert.deepEqual(requests, [null, `bytes=${cut}-`]);
});
