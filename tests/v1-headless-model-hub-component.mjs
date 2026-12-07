import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LocalAiEngine } from '../src/main/ai/engine.ts';
import { readGgufMetadata } from '../src/main/ai/gguf.ts';
import { disposableDirectory, removeDisposable } from './browser-fixture.mjs';

const [sourceArg, workerArg, evidenceArg] = process.argv.slice(2);
assert.ok(sourceArg && workerArg && evidenceArg, 'Provide a GGUF file, matching native worker, and evidence output.');
const source = resolve(sourceArg);
const worker = resolve(workerArg);
const evidenceFile = resolve(evidenceArg);
const expected = '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d';

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

assert.equal(await sha256(source), expected);
const metadata = await readGgufMetadata(source);
assert.equal(metadata.chatFormat, 'chatml');
const directory = await disposableDirectory('test');
const engine = new LocalAiEngine({ modelsDir: join(directory, 'models'), workerPath: worker, onChange() {} });
try {
  await engine.initialize();
  const importStarted = performance.now();
  const id = await engine.modelStore.importFile(source);
  const importMs = Math.round(performance.now() - importStarted);
  assert.equal(id, `local-${expected}`);
  assert.equal(engine.modelStore.artifact(id).integrity, 'local-fingerprint');
  const loadStarted = performance.now();
  await engine.load(id, { context: 2048, threads: 4 }, randomUUID());
  const loadMs = Math.round(performance.now() - loadStarted);
  let firstTokenMs;
  let observed = '';
  const started = performance.now();
  const result = await engine.generate({
    owner: randomUUID(), model: id, task: 'assistant', prompt: 'What is the capital of France? Answer using the city name.',
    maxTokens: 42, context: 2048, threads: 4, idleMs: 10_000,
  }, ({ text }) => { firstTokenMs ??= Math.round(performance.now() - started); observed += text; });
  assert.equal(result.model, id);
  assert.match(observed, /\bParis\b/i);
  const { backend, offloadedLayers, threads, context } = engine.diagnostics();
  assert.equal(backend, 'cpu');
  await engine.unload(id);
  await engine.remove(id);
  assert.ok((await stat(source)).isFile());
  const report = {
    scope: 'Headless managed import with native worker, independent of the browser file picker',
    source, sha256: expected, metadata, worker, workerSha256: await sha256(worker), importMs, firstTokenMs, loadMs,
    observed, runtime: { backend, offloadedLayers, threads, context }, managedCopyRemoved: true, sourcePreserved: true,
  };
  await mkdir(dirname(evidenceFile), { recursive: true });
  await writeFile(evidenceFile, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
} finally {
  engine.dispose();
  await removeDisposable(directory);
}
