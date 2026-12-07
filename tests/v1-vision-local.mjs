import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, mkdtemp, readFile, rm } from 'node:fs/promises';
import { freemem, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { LocalAiEngine } from '../src/main/ai/engine.ts';
import { boundedVisionPng } from '../src/main/ai/vision.ts';
import { aiVision } from '../src/shared/ai.ts';
import { colorPng } from './vision-fixture.mjs';

const [pro, projector, device = 'cpu'] = process.argv.slice(2);
assert.ok(pro && projector && ['cpu', 'vulkan'].includes(device), 'Pass the exact Pro GGUF, matching projector and optional backend.');
const directory = await mkdtemp(join(tmpdir(), 'sapifortis-local-vision-'));
const workerPath = fileURLToPath(new URL('../native/ai/sapifortis-ai.exe', import.meta.url));
const engine = new LocalAiEngine({ modelsDir: directory, workerPath, onChange() {} });
const settings = { model: 'pro', task: 'assistant', generationMode: 'fast', preferredBackend: device, context: 1024, threads: 4, maxTokens: 24 };
const observations = [];
const prompt = 'What is the sole color of this image? Answer red or blue, one word.';

try {
  const red = colorPng([255, 0, 0]);
  const blue = colorPng([0, 0, 255]);
  const oversized = Buffer.from(red);
  oversized.writeUInt32BE(aiVision.imageMaxDimension + 1, 16);
  assert.ok(boundedVisionPng(red) && boundedVisionPng(blue));
  assert.ok(!boundedVisionPng(oversized) && !boundedVisionPng(red.subarray(0, 20)));
  await link(resolve(pro), engine.modelStore.path('pro'));
  await engine.initialize();
  assert.equal(engine.status().vision.projectorReady, false);
  await engine.importVisionProjector(resolve(projector), new AbortController().signal);
  assert.equal(engine.status().vision.projectorReady, true);

  for (const [name, image] of [['red', red], ['blue', blue]]) {
    const started = performance.now();
    let answer = '';
    let firstMs;
    const workerFreeBytes = freemem();
    const result = await engine.generate({ ...settings, owner: name, prompt, image }, event => {
      firstMs ??= Math.round(performance.now() - started);
      answer += event.text;
    });
    observations.push({ name, answer, result, firstMs, totalMs: Math.round(performance.now() - started), workerFreeBytes });
    assert.match(answer.trim(), new RegExp(`^${name}[.!]?$`, 'i'));
    assert.equal(result.backend, device);
    assert.equal(result.offloadedLayers > 0, device === 'vulkan');
    assert.equal(engine.diagnostics(), undefined);
  }
  assert.equal(engine.status().models.find(model => model.id === 'pro').state, 'installed');

  let emitted = false;
  const cancel = assert.rejects(engine.generate({ ...settings, owner: 'stop-image', prompt, image: red }, () => { emitted = true; }), /cancelled/);
  for (let attempt = 0; attempt < 300 && !engine.diagnostics(); ++attempt) await wait(10);
  const stopped = performance.now();
  engine.cancel('stop-image');
  await cancel;
  assert.equal(emitted, false);
  assert.equal(engine.diagnostics(), undefined);
  const exe = device === 'cpu' ? workerPath : join(dirname(workerPath), 'vulkan', 'sapifortis-ai-vulkan.exe');
  console.log(JSON.stringify({ device, worker: basename(exe), workerSha256: createHash('sha256').update(await readFile(exe)).digest('hex'),
    projectorSha256: aiVision.projector.sha256, positive: observations,
    cancel: { emitted, wallMs: Math.round(performance.now() - stopped), unloaded: true } }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ device, observations, error: error.message, stack: error.stack }, null, 2));
  process.exitCode = 1;
} finally {
  await engine.unload();
  engine.dispose();
  if (dirname(directory) === tmpdir()) await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
