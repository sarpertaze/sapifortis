import assert from 'node:assert/strict';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { diskSha256, LlamaWorker } from '../../src/main/services/llama-worker.js';
import { OFFICIAL_MODELS } from '../../src/main/services/model-registry.js';

const input = process.argv[2];
const vulkan = process.argv.includes('--vulkan');
const fallback = process.argv.includes('--fallback');
assert.ok(input, 'Pass the path to the pinned Light fixture.');
const root = await mkdtemp(path.join(tmpdir(), 'sapifortis-light-test-'));
const pin = OFFICIAL_MODELS.find((item) => item.id === 'light')!;
const modelPath = path.resolve(input);
assert.equal(await diskSha256(modelPath), pin.sha256);
const worker = new LlamaWorker(path.resolve('.cache/native/llama'), root,
  vulkan ? path.resolve('.cache/native/llama-vulkan') : undefined);
const prompts = [
  { locale: 'en', instruction: 'Answer in English.', prompt: 'What is the capital of Canada? Reply with only the city name.', expected: /Ottawa/iu },
  { locale: 'tr', instruction: 'Türkçe yanıt ver.', prompt: 'Türkiye’nin başkenti hangi şehirdir? Yalnızca şehrin adını yaz.', expected: /Ankara/iu },
  { locale: 'sv', instruction: 'Svara på svenska.', prompt: 'Vilken stad är Sveriges huvudstad? Svara bara med stadens namn.', expected: /Stockholm/iu },
];
let failed = 0;
try {
  for (const fixture of prompts) {
    const result = await worker.chat({
      profile: 'fixture', modelPath, modelBytes: pin.bytes, context: pin.context, tokens: 128,
      thinking: false, device: vulkan || fallback ? 'vulkan' : 'cpu', signal: new AbortController().signal,
      messages: [
        { role: 'system', content: `You are a local text assistant. ${fixture.instruction} Be concise. State when you are unsure.` },
        { role: 'user', content: fixture.prompt },
      ],
    });
    const correct = fixture.expected.test(result.text);
    assert.equal(result.backend, vulkan ? 'Vulkan' : 'CPU', result.reason);
    if (vulkan) assert.ok(result.offloadedLayers > 0);
    if (fallback) assert.ok(result.reason?.includes('Vulkan'));
    if (!correct) failed++;
    console.log(JSON.stringify({ locale: fixture.locale, artifact: pin.filename, sha256: pin.sha256, correct, ...result }));
  }
  assert.equal(failed, 0, `${failed} pinned Light content assertions failed.`);
} finally {
  worker.unload();
  await rmdir(root).catch(() => undefined);
}
