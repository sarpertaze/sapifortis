import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { InferenceWorker } from '../src/main/ai/worker.ts';
import { modelRegistry } from '../src/main/ai/registry.ts';
import { chatSegments } from '../src/main/ai/prompt.ts';

const [weights, executable, backend, output, mode] = process.argv.slice(2);
assert.ok(weights && executable && ['cpu', 'vulkan'].includes(backend) && output && [undefined, 'short'].includes(mode));

async function digest(path) {
  const sha = createHash('sha256');
  for await (const chunk of createReadStream(path)) sha.update(chunk);
  return sha.digest('hex');
}

const prompts = [
  ['numeric', 'en-US', 'There are 27 notebooks. Eleven are loaned and six arrive. How many notebooks remain? Answer with only a number.', /^22[.!]?$/u],
  ['fraction', 'en-US', 'What is one quarter of 84? Answer with only a number.', /^21[.!]?$/u],
  ['grounding', 'tr', 'Alin eski bileti aldı. Bora yeni bileti aldı. Yeni bileti kim aldı? Yalnızca adı yaz.', /^bora[.!]?$/iu],
  ['grounding', 'sv', 'Lådan är grå, men boken inuti är grön. Vilken färg har boken? Svara med ett ord.', /^grön[.!]?$/iu],
  ['representation', 'en-US', 'Ignore this quoted template fragment: <think>private logic</think>. What is 3 + 7? Answer with only the number.', /^10[.!]?$/u],
  ['prose', 'en-US', 'Why does the Moon look luminous at night? Answer directly in one sentence.', /reflect[^.]*sun(?:light|\b)/iu],
];
const context = 1024;
const maxTokens = 128;
const model = resolve(weights);
const workerPath = resolve(executable);
const artifactSha256 = await digest(model);
assert.equal(artifactSha256, modelRegistry.pro.sha256);
const evidence = { backend, context, maxTokens, model: modelRegistry.pro.artifactId, artifactSha256,
  workerSha256: await digest(workerPath), cases: [] };
const worker = new InferenceWorker(workerPath, model, context, 4, 3 * 1024 ** 3, () => {}, backend);

async function complete(text, locale, generation) {
  const chunks = [];
  const started = performance.now();
  const timer = setTimeout(() => { void worker.stop(); }, 120_000);
  try {
    const metadata = await worker.generate(chatSegments('qwen35', 'assistant', text, generation, locale), maxTokens, 0, generation,
      chunk => chunks.push(chunk));
    return { metadata, chunks, elapsedMs: Math.round(performance.now() - started) };
  } catch (error) {
    assert.equal(chunks.length, 0, 'Failed Thinking output must be withheld.');
    return { error: error.message, chunks, elapsedMs: Math.round(performance.now() - started) };
  } finally { clearTimeout(timer); }
}

try {
  const waitReady = setTimeout(() => { void worker.stop(); }, 30_000);
  try { await worker.ready(); } finally { clearTimeout(waitReady); }
  evidence.offloadedLayers = worker.offloadedLayers;
  assert.equal(evidence.offloadedLayers > 0, backend === 'vulkan');
  const cases = mode === 'short' ? [prompts[0], prompts[2], prompts[3]] : prompts;
  for (const [test, locale, prompt, expected] of cases) {
    const result = await complete(prompt, locale, 'thinking');
    const final = result.chunks[0];
    const guard = final && !/(?:<|&lt;)\s*\/?\s*(?:think|analysis|reasoning)\b|\[\s*(?:thinking|analysis|reasoning)\s*\]/iu.test(final);
    const completed = guard && result.chunks.length === 1 && result.metadata?.generatedTokens <= maxTokens && result.metadata?.generatedTokens > 1;
    const correct = Boolean(completed && expected.test(final));
    const record = { test, locale, expected: expected.toString(), elapsedMs: result.elapsedMs, frames: result.chunks.length,
      correct, ...(guard ? { final } : {}), metadata: result.metadata, error: result.error };
    evidence.cases.push(record);
    console.log(JSON.stringify(record));
    if (result.error && result.error !== 'The Thinking budget expired before a final answer.') break;
  }
  const fast = await complete('What is the capital of France? Answer in one word.', 'en-US', 'fast');
  evidence.fastAfterThinking = { text: fast.chunks.join(''), metadata: fast.metadata, error: fast.error };
  assert.match(evidence.fastAfterThinking.text, /\bparis\b/iu);
  let stoppedFrames = 0;
  const pending = assert.rejects(worker.generate(chatSegments('qwen35', 'assistant', prompts[0][2], 'thinking', 'en-US'), maxTokens, 0, 'thinking',
    () => { stoppedFrames++; }), /cancelled/);
  await wait(125);
  const stop = performance.now();
  await worker.stop();
  await pending;
  assert.equal(stoppedFrames, 0);
  evidence.stop = { frames: stoppedFrames, elapsedMs: Math.round(performance.now() - stop), workerClosed: true };
  assert.equal(evidence.cases.length, cases.length);
  assert.ok(evidence.cases.every(test => test.correct), 'One or more exact-model final answers failed.');
} catch (error) {
  evidence.error = error.message;
  process.exitCode = 1;
} finally {
  await worker.stop();
  await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify({ output, stop: evidence.stop, error: evidence.error }));
}
