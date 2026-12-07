import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { LocalAiEngine } from '../src/main/ai/engine.ts';

const input = process.argv[2];
if (!input) throw new Error('Pass an isolated directory with the pinned GGUF files or --download.');
const download = input === '--download';
const modelsDir = download ? await mkdtemp(join(tmpdir(), 'sapifortis-ai-')) : resolve(input);
const workerPath = fileURLToPath(new URL('../native/ai/sapifortis-ai.exe', import.meta.url));
const engine = new LocalAiEngine({ modelsDir, workerPath, onChange() {} });
const originalFetch = globalThis.fetch;
const cases = [];
const run = async (name, model, task, prompt, options = {}) => {
  let streamed = '';
  let first = null;
  const start = performance.now();
  const result = await engine.generate({
    owner: name, model, task, prompt: JSON.stringify(prompt), context: 1024,
    threads: 4, maxTokens: 64, idleMs: 0, ...options,
  }, ({ text }) => {
    first ??= performance.now();
    streamed += text;
  });
  assert.ok(streamed.trim());
  cases.push({ name, model: result.model, firstChunkMs: Math.round(first - start),
    elapsedMs: Math.round(performance.now() - start), text: streamed });
  return { ...result, streamed };
};

try {
  await engine.initialize();
  assert.equal(engine.status().runtimeAvailable, true);
  if (download) {
    await Promise.all(engine.status().models.map(({ id }) => engine.install(id)));
  }
  assert.ok(engine.status().models.every(({ state }) => state === 'installed'));
  globalThis.fetch = () => { throw new Error('An inference path unexpectedly attempted a network request.'); };

  const tabs = await run('Nano structured grouping', 'auto', 'tabs', {
    request: 'Name a concise group for this tab.',
    context: { selectedTab: 'Recipe for hearty lentil and spinach soup' },
  });
  assert.equal(tabs.model, 'nano');
  assert.ok(JSON.parse(tabs.streamed).group.trim());
  const control = await run('Light structured controls', 'light', 'control', { request: 'Open browser settings' });
  assert.deepEqual(JSON.parse(control.streamed), { action: 'settings' });
  await run('Advanced English', 'advanced', 'assistant', { request: 'In one sentence, explain why the sky is blue.' });
  await run('Advanced Turkish', 'advanced', 'assistant', { request: 'Bir cümleyle Ankara Türkiye için neden önemlidir?' });
  await run('Advanced Swedish', 'advanced', 'assistant', { request: 'Förklara på svenska med en mening varför löv blir gula på hösten.' });

  await assert.rejects(engine.generate({
    owner: 'cancel-in-flight', model: 'advanced', task: 'assistant',
    prompt: 'Explain the soundtrack of a fictional film in detail.', context: 1024,
    threads: 4, maxTokens: 256, idleMs: 3000,
  }, () => engine.cancel('cancel-in-flight')), /cancelled/);
  assert.ok(engine.status().models.every(({ state }) => state === 'installed'));
  await run('Recovery and timed unload', 'advanced', 'assistant', { request: 'What is two plus two?' }, { idleMs: 100 });
  assert.equal(engine.status().models.find(({ id }) => id === 'advanced').state, 'active');
  for (let i = 0; engine.status().models.some(({ state }) => state === 'active') && i < 40; i++) await sleep(50);
  assert.ok(engine.status().models.every(({ state }) => state === 'installed'));
  console.log(JSON.stringify({ modelsDir, cases, cancellationRecovered: true, timedUnload: true }, null, 2));
} finally {
  globalThis.fetch = originalFetch;
  engine.dispose();
}
