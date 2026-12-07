import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { InferenceWorker, type InferenceSampling } from '../src/main/ai/worker.js';

async function usingWorker(identity: string, completion: [number, number],
  run: (worker: InferenceWorker) => Promise<void>, wire: {
    kind?: 'T' | 'F'; text?: string; completionDelay?: number; expectedBackend?: 'cpu' | 'vulkan'; projector?: string;
  } = {}): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-test-worker-'));
  const mock = join(directory, 'wire.cjs');
  const source = `
const send = (kind, body) => {
  const header = Buffer.alloc(5);
  header[0] = kind.charCodeAt(0); header.writeUInt32LE(body.length, 1);
  process.stdout.write(Buffer.concat([header, body]));
};
send('R', Buffer.from(${JSON.stringify(identity)}));
process.stdin.once('data', () => {
  send(${JSON.stringify(wire.kind ?? 'T')}, Buffer.from(${JSON.stringify(wire.text ?? 'answer')}));
  const completion = Buffer.alloc(8);
  completion.writeUInt32LE(${completion[0]});
  completion.writeUInt32LE(${completion[1]}, 4);
  setTimeout(() => send('D', completion), ${wire.completionDelay ?? 0});
});
`;
  await writeFile(mock, source);
  const worker = new InferenceWorker(process.execPath, mock, 1024, 1, 1024 ** 3, () => {}, wire.expectedBackend, wire.projector);
  try { await run(worker); }
  finally {
    await worker.stop();
    if (dirname(directory) === tmpdir()) await rm(directory, { recursive: true, force: true });
  }
}

const request = (worker: InferenceWorker, mode: InferenceSampling, onText: (text: string) => void = () => {}) =>
  worker.generate(['trusted prefix', 'user message', 'trusted suffix'], 32, 0, mode, onText);

test('worker requires the exact versioned CPU handshake', async () => {
  await usingWorker('sapifortis-ai/4;cpu;0', [4, 0], worker =>
    assert.rejects(worker.ready(), /invalid response/));
});

test('worker authenticates the requested backend and validates the offloaded layer count', async () => {
  await usingWorker('sapifortis-ai/5;vulkan;26;text', [2, 0], async worker => {
    await worker.ready();
    assert.equal(worker.backend, 'vulkan');
    assert.equal(worker.offloadedLayers, 26);
  }, { expectedBackend: 'vulkan' });
  await usingWorker('sapifortis-ai/5;vulkan;26;text', [2, 0], worker =>
    assert.rejects(worker.ready(), /invalid response/));
  await usingWorker('sapifortis-ai/5;vulkan;0;text', [2, 0], worker =>
    assert.rejects(worker.ready(), /invalid response/), { expectedBackend: 'vulkan' });
});

test('worker binds image requests to the vision handshake and cannot combine them with Thinking', async () => {
  await usingWorker('sapifortis-ai/5;cpu;0;text', [1, 0], worker =>
    assert.rejects(worker.ready(), /invalid response/), { projector: 'projector.gguf' });
  await usingWorker('sapifortis-ai/5;cpu;0;vision', [1, 0], async worker => {
    await worker.ready();
    const segments = ['prefix', 'user image prompt', 'suffix'] as const;
    const image = Buffer.from('test-only bytes');
    assert.throws(() => worker.generate([...segments], 32, 0, 'thinking', () => {}, image), /invalid image/i);
    assert.throws(() => worker.generate([...segments], 32, 0, 'fast', () => {}), /invalid image/i);
    let text = '';
    await worker.generate([...segments], 32, 0, 'fast', chunk => { text += chunk; }, image);
    assert.equal(text, 'answer');
  }, { projector: 'projector.gguf' });
});

test('Thinking completion can record the reasoning boundary without changing the streamed text', async () => {
  await usingWorker('sapifortis-ai/5;cpu;0;text', [16, 1], async worker => {
    await worker.ready();
    let answer = '';
    const completion = await request(worker, 'thinking', chunk => { answer += chunk; });
    assert.equal(answer, 'answer');
    assert.deepEqual(completion, { generatedTokens: 16, thinkingBudgetReached: true });
  }, { kind: 'F' });
});

test('worker rejects impossible completion metadata and hidden-phase flags outside Thinking', async () => {
  await usingWorker('sapifortis-ai/5;cpu;0;text', [33, 0], async worker => {
    await worker.ready();
    await assert.rejects(request(worker, 'standard'), /invalid response/);
  });
  await usingWorker('sapifortis-ai/5;cpu;0;text', [16, 1], async worker => {
    await worker.ready();
    await assert.rejects(request(worker, 'fast'), /invalid response/);
  });
});

test('Thinking rejects incremental text and final frames with reasoning markers', async () => {
  await usingWorker('sapifortis-ai/5;cpu;0;text', [16, 1], async worker => {
    await worker.ready();
    await assert.rejects(request(worker, 'thinking', () => assert.fail('Thinking emitted partial text')), /invalid response/);
  });
  await usingWorker('sapifortis-ai/5;cpu;0;text', [16, 1], async worker => {
    await worker.ready();
    await assert.rejects(request(worker, 'thinking', () => assert.fail('Thinking emitted marked reasoning')), /invalid response/);
  }, { kind: 'F', text: '[Reasoning] </think> 12' });
});

test('Stopping after a final frame is received discards it until completion', async () => {
  await usingWorker('sapifortis-ai/5;cpu;0;text', [16, 1], async worker => {
    await worker.ready();
    const response = assert.rejects(request(worker, 'thinking', () => assert.fail('Cancelled final text was emitted')), /cancelled/);
    await delay(150);
    await worker.stop();
    await response;
  }, { kind: 'F', completionDelay: 1_000 });
});
