// Standalone feasibility probe. Acquisition uses Mozilla's public artifact paths. Inference receives local bytes in a worker without network globals.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { gunzipSync, zstdDecompressSync } from 'node:zlib';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 'test-results/remaining-work/bergamot');
const firefoxCommit = 'bb5b6b60894f42df2d166385baa4eed651eab471';
const firefoxSource = `https://raw.githubusercontent.com/mozilla-firefox/firefox/${firefoxCommit}`;
const mozillaAssets = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data';
const wasmPath = `${mozillaAssets}/firefox-ci/wasm/bergamot-translator.wasm.zst`;
const wasmDigest = '327fcfc7b7e9d95f6fa0844ebf899cfc05469872ef02d3aef5783182839a6255';
const gluePath = `${firefoxSource}/toolkit/components/translations/bergamot-translator/bergamot-translator.js`;
const licensePath = `${firefoxSource}/toolkit/components/translations/bergamot-translator/LICENSE`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fetchAsset(url, limit, expected) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' });
  assert.equal(response.status, 200, `HTTP failure for ${url}`);
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  assert.ok(contentLength <= limit);
  const chunks = [];
  const reader = response.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      assert.ok(size <= limit);
      chunks.push(chunk.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  if (expected) assert.equal(sha256(bytes), expected, `official artifact hash for ${url}`);
  return bytes;
}

async function languageFiles(registry, pair) {
  const release = registry.models[pair]?.find(({ releaseStatus }) => releaseStatus === 'Release');
  assert.ok(release);
  const records = {};
  const buffers = {};
  for (const [key, name] of [['model', 'model'], ['vocab', 'vocab'], ['lex', 'lexicalShortlist']]) {
    const asset = release.files[name];
    assert.match(asset.path, new RegExp(`^models/${pair}/[0-9A-Za-z_.-]+/exported/[0-9A-Za-z_.-]+\\.gz$`));
    const url = `${mozillaAssets}/${asset.path}`;
    const packed = await fetchAsset(url, key === 'model' ? 24_000_000 : 8_000_000);
    const raw = gunzipSync(packed, { maxOutputLength: key === 'model' ? 20_000_000 : 12_000_000 });
    if (asset.uncompressedSize) assert.equal(raw.length, asset.uncompressedSize);
    if (asset.uncompressedHash) assert.equal(sha256(raw), asset.uncompressedHash);
    records[key] = { url, packedBytes: packed.length, packedSha256: sha256(packed), bytes: raw.length, sha256: sha256(raw), upstreamRawHash: asset.uncompressedHash ?? null };
    buffers[key] = raw;
  }
  return { pair, records, buffers };
}

const workerSource = `
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const diagnostics = [];
const sandbox = vm.createContext({ setTimeout, clearTimeout, TextDecoder, TextEncoder,
  console: { log: (...args) => diagnostics.push(args.join(' ')), warn: (...args) => diagnostics.push(args.join(' ')), error: (...args) => diagnostics.push(args.join(' ')) } });
const factory = vm.runInContext(workerData.glue + '\\nloadBergamot', sandbox, { timeout: 1000 });
const begin = performance.now();
const initialized = new Promise((resolve, reject) => {
  const engine = factory({ wasmBinary: workerData.wasm, INITIAL_MEMORY: 41943040,
    print: value => diagnostics.push(String(value)), printErr: value => diagnostics.push(String(value)),
    onAbort: value => reject(Error(String(value))), onRuntimeInitialized: () => queueMicrotask(() => resolve(engine)) });
});
initialized.then(engine => {
  const compiledMs = performance.now() - begin;
  const result = [];
  const config = '\\n            ' + Object.entries({ 'beam-size': 1, normalize: 1, 'word-penalty': 0, 'max-length-break': 128,
    'mini-batch-words': 1024, workspace: 128, 'max-length-factor': 2, 'skip-cost': true, 'cpu-threads': 0,
    quiet: true, 'quiet-translation': true, 'gemm-precision': 'int8shiftAlphaAll', alignment: 'soft' })
    .map(([key,value]) => key + ': ' + value).join('\\n            ') + '\\n            ';
  const alloc = (bytes, alignment) => { const memory = new engine.AlignedMemory(bytes.byteLength, alignment); memory.getByteArrayView().set(bytes); return memory; };
  for (const item of workerData.models) {
    const start = performance.now();
    const [from, to] = item.pair.split('-');
    const model = alloc(item.buffers.model, 256);
    const shortlist = alloc(item.buffers.lex, 64);
    const vocab = alloc(item.buffers.vocab, 64);
    const vocabList = new engine.AlignedMemoryList();
    vocabList.push_back(vocab);
    const translator = new engine.TranslationModel(from, to, config, model, shortlist, vocabList, null);
    const service = new engine.BlockingService({ cacheSize: 0 });
    const messages = new engine.VectorString();
    const options = new engine.VectorResponseOptions();
    messages.push_back(from === 'tr' ? 'Küçük sarı kuş yeşil bahçede şarkı söylüyor.' : from === 'sv'
      ? 'Den lilla gula fågeln sjunger i den gröna trädgården.' : 'The small yellow bird sings in the green garden.');
    options.push_back({ qualityScores: false, alignment: true, html: false });
    const responses = service.translate(translator, messages, options);
    const response = responses.get(0);
    const translation = response.getTranslatedText();
    const milliseconds = performance.now() - start;
    assert.match(translation, to === 'sv' ? /fågel|trädgård/i : to === 'tr' ? /kuş|bahçe/i : /bird|garden/i);
    result.push({ pair: item.pair, translation, loadAndInferenceMs: milliseconds });
    response.delete();
    responses.delete();
    messages.delete();
    options.delete();
    service.delete();
    translator.delete();
    vocabList.delete();
    vocab.delete();
    shortlist.delete();
    model.delete();
  }
  parentPort.postMessage({ compiledMs, results: result, diagnostics: diagnostics.slice(-8) });
}).catch(error => parentPort.postMessage({ error: error.message, diagnostics: diagnostics.slice(-12) }));
`;

await mkdir(out, { recursive: true });
const [packedWasm, glue, registryBytes, license] = await Promise.all([
  fetchAsset(wasmPath, 1_211_955, wasmDigest), fetchAsset(gluePath, 150_000),
  fetchAsset(`${mozillaAssets}/db/models.json`, 1_000_000), fetchAsset(licensePath, 25_000),
]);
assert.equal(packedWasm.length, 1_211_955);
assert.match(glue.toString('utf8'), /v0\.6\.0\+eea6e5a8/);
const wasm = zstdDecompressSync(packedWasm, { maxOutputLength: 15_000_000 });
const registry = JSON.parse(registryBytes.toString('utf8'));
const models = await Promise.all(['en-tr', 'tr-en', 'en-sv', 'sv-en'].map(pair => languageFiles(registry, pair)));
const worker = new Worker(workerSource, { eval: true, workerData: { wasm, glue: glue.toString('utf8'), models }, resourceLimits: { maxOldGenerationSizeMb: 128 } });
let result;
try {
  result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Independent translation proof exceeded 30 seconds')), 30000);
    worker.once('error', error => { clearTimeout(timer); reject(error); });
    worker.once('message', data => { clearTimeout(timer); resolve(data); });
  });
} finally { await worker.terminate(); }
const proof = { firefoxCommit, runtimeVersion: 'v0.6.0+eea6e5a8', wasmAbi: '4.0', registryGenerated: registry.generated,
  wasm: { url: wasmPath, packedBytes: packedWasm.length, packedSha256: wasmDigest, unpackedSha256: sha256(wasm), bytes: wasm.length },
  glue: { url: gluePath, bytes: glue.length, sha256: sha256(glue) }, license: { spdx: 'MPL-2.0', url: licensePath, sha256: sha256(license) },
  models: Object.fromEntries(models.map(item => [item.pair, item.records])), ...result };
await writeFile(path.join(out, 'readback.json'), JSON.stringify(proof, null, 2));
assert.ok(!result.error, `${result.error}\n${result.diagnostics?.join('\n')}`);
console.log(JSON.stringify({ firefoxCommit, compiledMs: result.compiledMs, results: result.results }, null, 2));
