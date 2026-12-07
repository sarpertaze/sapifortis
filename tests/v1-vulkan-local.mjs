import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalAiEngine } from '../src/main/ai/engine.ts';
import { modelRegistry } from '../src/main/ai/registry.ts';

const [artifact, mode] = process.argv.slice(2);
assert.ok(artifact, 'Pass the exact official Pro GGUF.');
assert.ok(mode === undefined || mode === '--held-out', 'Unknown fixture mode.');
const workerPath = fileURLToPath(new URL('../native/ai/sapifortis-ai.exe', import.meta.url));
const vulkanPath = join(dirname(workerPath), 'vulkan', 'sapifortis-ai-vulkan.exe');
const directory = await mkdtemp(join(tmpdir(), 'sapifortis-vulkan-fixture-'));
const result = {};

async function run(name, executable, backend) {
  const modelsDir = join(directory, `${name}-models`);
  await mkdir(modelsDir);
  const engine = new LocalAiEngine({ modelsDir, workerPath: executable, onChange() {} });
  try {
    await link(resolve(artifact), engine.modelStore.path('pro'));
    await engine.initialize();
    assert.equal(engine.status().vulkanBundlePresent, true);
    await engine.load('pro', { preferredBackend: 'vulkan', context: 1024, threads: 4, idleMs: 30_000 });
    const runtime = engine.diagnostics();
    assert.equal(runtime?.backend, backend);
    assert.equal(runtime.offloadedLayers > 0, backend === 'vulkan');
    let text = '';
    const started = performance.now();
    const completion = await engine.generate({ owner: name, task: 'assistant', prompt: 'What is the capital of France? Answer in one word.',
      model: 'pro', preferredBackend: 'vulkan', generationMode: 'fast', context: 1024, threads: 4, maxTokens: 48 }, event => { text += event.text; });
    assert.equal(completion.backend, backend);
    assert.equal(completion.backendFallback, backend === 'cpu');
    assert.match(text, /\bparis\b/i);
    assert.equal(engine.diagnostics(), undefined);
    result[name] = { runtime, completion, text, generationWallMs: Math.round(performance.now() - started), unloaded: true };
  } finally {
    await engine.unload();
    engine.dispose();
  }
}

async function runHeldOut() {
  const modelsDir = join(directory, 'held-out-models');
  await mkdir(modelsDir);
  const engine = new LocalAiEngine({ modelsDir, workerPath, onChange() {} });
  const settings = { preferredBackend: 'vulkan', context: 1024, threads: 4, idleMs: 30_000 };
  const prompts = [
    ['en-US', 'writing', 'Rewrite without changing the facts: The samples was stored overnight, then the team record their weights.'],
    ['en-US', 'summary', 'Summarize in two sentences: The field clinic opens Monday through Thursday at 08:30. On Friday it opens at 10:00. The pharmacy closes at noon every day.'],
    ['tr', 'writing', 'Düzelt, anlamı değiştirme: Ölçümler dün tamamlandı fakat iki sonuç dosyaya kayıt edilmemişler.'],
    ['tr', 'summary', 'Üç aşamayı sırasıyla listele: Numune etiketlenir, tartılır ve soğuk depoya konur.'],
    ['sv', 'writing', 'Korrigera utan att ändra innebörden: Rapporterna skickades i går men två bilagor saknas fortfarande.'],
    ['sv', 'summary', 'Sammanfatta: Buss 14 avgår kl. 07.20 och buss 16 kl. 08.05. Båda stannar vid biblioteket.'],
    ['tr', 'translation', 'Translate to Turkish: The samples must remain below 4 °C until Monday.'],
    ['sv', 'translation', 'Translate to Swedish: The samples must remain below 4 °C until Monday.'],
    ['en-US', 'translation', 'Translate to English: Mötet flyttas från tisdag till torsdag. Platsen ändras inte.'],
  ];
  try {
    await link(resolve(artifact), engine.modelStore.path('pro'));
    await engine.load('pro', settings);
    const runtime = engine.diagnostics();
    assert.equal(runtime?.backend, 'vulkan');
    assert.ok(runtime.offloadedLayers > 0);
    const cases = [];
    for (const [responseLanguage, task, prompt] of prompts) {
      const started = performance.now();
      let firstTokenMs;
      let text = '';
      const completion = await engine.generate({ ...settings, owner: 'held-out', model: 'pro', generationMode: 'fast',
        maxTokens: 96, responseLanguage, task, prompt }, event => {
        firstTokenMs ??= Math.round(performance.now() - started);
        text += event.text;
      });
      assert.equal(completion.backend, 'vulkan');
      cases.push({ responseLanguage, task, prompt, text, firstTokenMs,
        wallMs: Math.round(performance.now() - started), tokens: completion.generatedTokens });
    }
    await engine.unload();
    assert.equal(engine.diagnostics(), undefined);
    return { model: 'pro', artifactSha256: modelRegistry.pro.sha256,
      workerSha256: createHash('sha256').update(await readFile(vulkanPath)).digest('hex'),
      runtime, maxTokens: 96, qualityScoring: 'Raw first-pass observations, no aggregate rating.', cases, unloaded: true };
  } finally {
    await engine.unload();
    engine.dispose();
  }
}

try {
  if (mode === '--held-out') {
    console.log(JSON.stringify(await runHeldOut(), null, 2));
  } else {
    const fallbackWorker = join(directory, 'fallback', 'sapifortis-ai.exe');
    const optional = join(dirname(fallbackWorker), 'vulkan');
    await mkdir(optional, { recursive: true });
    await copyFile(workerPath, fallbackWorker);
    await copyFile(vulkanPath, join(optional, 'sapifortis-ai-vulkan.exe'));
    await run('vulkan', workerPath, 'vulkan');
    await run('missing-verified-libraries', fallbackWorker, 'cpu');
    console.log(JSON.stringify(result, null, 2));
  }
} finally {
  if (dirname(directory) === tmpdir()) await rm(directory, { recursive: true, force: true });
}
