import assert from 'node:assert/strict';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { diskSha256, LlamaWorker } from '../../src/main/services/llama-worker.js';
import { interpretNano, nanoMessages, nanoSchema, validateNanoOutput } from '../../src/main/services/nano-proposal.js';

const modelPath = process.argv[2];
const vulkan = process.argv.includes('--vulkan');
assert.ok(modelPath, 'Pass the path to the pinned Nano fixture.');
const root = await mkdtemp(path.join(tmpdir(), 'sapifortis-worker-test-'));
// Historical worker fixture only. This is not a selectable browser model.
const pin = { filename: 'LFM2.5-230M-QAD-Q4_0.gguf', bytes: 149081056, context: 1024,
  sha256: 'e75f83268de11b2a1bcfab5f3b5c5c0c97569ddbbc0990aad88437e45b8ba292' };
assert.equal(await diskSha256(modelPath), pin.sha256);
const worker = new LlamaWorker(path.resolve('.cache/native/llama'), root,
  vulkan ? path.resolve('.cache/native/llama-vulkan') : undefined);
try {
  const fixtures = [
    ['Open Settings.', 'open-settings'],
    ['Yardımı aç.', 'open-help'],
    ['Bokmärk den här sidan.', 'bookmark-active'],
    ['Group tabs matching "Linux".', 'group-tabs'],
  ] as const;
  for (const [prompt, action] of fixtures) {
    const command = interpretNano(prompt);
    const result = await worker.chat({
      profile: 'fixture', modelPath: path.resolve(modelPath), modelBytes: pin.bytes,
      messages: nanoMessages(command), responseSchema: nanoSchema, context: pin.context, tokens: 64, thinking: false,
      device: vulkan ? 'vulkan' : 'cpu',
      signal: new AbortController().signal,
    });
    const proposal = validateNanoOutput(command, result.text);
    assert.equal(proposal.action, action);
    assert.equal(result.backend, vulkan ? 'Vulkan' : 'CPU', result.reason);
    if (vulkan) assert.ok(result.offloadedLayers > 0);
    console.log(JSON.stringify({ prompt, artifact: pin.filename, sha256: pin.sha256, action, ...result }));
  }
  const cancel = new AbortController();
  setTimeout(() => cancel.abort(), 50).unref();
  await assert.rejects(worker.chat({
    profile: 'fixture', modelPath: path.resolve(modelPath), modelBytes: pin.bytes,
    messages: nanoMessages(interpretNano('Open Settings.')), responseSchema: nanoSchema,
    context: pin.context, tokens: 64, thinking: false, device: vulkan ? 'vulkan' : 'cpu', signal: cancel.signal,
  }), /stopped/u);
  console.log('Verified Stop terminates the active worker.');
} finally {
  worker.unload();
  await rmdir(root).catch(() => undefined);
}
