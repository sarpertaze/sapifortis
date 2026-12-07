import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { LocalAiEngine } from '../src/main/ai/engine.ts';

assert.ok(process.argv[2], 'Pass the isolated directory containing the verified GGUF files.');
const workerPath = fileURLToPath(new URL('../native/ai/sapifortis-ai.exe', import.meta.url));
const engine = new LocalAiEngine({ modelsDir: resolve(process.argv[2]), workerPath, onChange() {} });
const originalFetch = globalThis.fetch;
const threads = 4;
const cases = [
  { model: 'nano', task: 'tabs', context: 1024, input: { request: 'Categorize this tab.', context: { selectedTab: 'Field notes for a study' } } },
  { model: 'light', task: 'control', context: 2048, input: { request: 'Open browser settings.' } },
  { model: 'advanced', task: 'assistant', context: 4096, input: { request: 'Explain in one sentence why the sky appears blue.' } },
];

function workerMemory() {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$worker = Get-CimInstance Win32_Process -Filter "ParentProcessId = ${process.pid} AND Name = 'sapifortis-ai.exe'"; $worker | Select-Object -ExpandProperty WorkingSetSize`],
    { encoding: 'utf8', windowsHide: true, timeout: 8_000 });
  if (result.error || result.status !== 0) throw new Error('Windows process memory could not be sampled.');
  return result.stdout.trim().split(/\s+/u).filter(Boolean).map(Number);
}

try {
  await engine.initialize();
  assert.ok(engine.status().models.every(model => model.state === 'installed'));
  globalThis.fetch = () => { throw new Error('Unexpected network request during inference.'); };
  const rows = [];
  for (const { model, task, context, input } of cases) {
    assert.deepEqual(workerMemory(), []);
    await engine.generate({ owner: model, model, task, context, threads, maxTokens: 64,
      prompt: JSON.stringify(input), idleMs: 20_000 }, () => {});
    const [workingSetBytes, ...otherWorkers] = workerMemory();
    assert.ok(workingSetBytes > 0);
    assert.equal(otherWorkers.length, 0);
    engine.unload();
    for (let attempts = 0; engine.status().models.some(item => item.state === 'active') && attempts < 50; ++attempts) {
      await delay(100);
    }
    assert.deepEqual(workerMemory(), []);
    rows.push({ model, context, workingSetBytes, workingSetMiB: Math.round(workingSetBytes / 1024 ** 2 * 10) / 10, workersAfterUnload: 0 });
  }
  const output = {
    measurement: 'One Windows worker process working-set sample directly after generation, while intentionally resident. Excludes browser and other processes.',
    os: release(), hostCpu: cpus()[0]?.model, hostRamBytes: totalmem(), threads, maxTokens: 64, rows,
  };
  const evidence = new URL('../evidence/v1.0.0/', import.meta.url);
  await mkdir(evidence, { recursive: true });
  await writeFile(new URL('worker-working-set.json', evidence), JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify(output, null, 2));
} finally {
  globalThis.fetch = originalFetch;
  engine.dispose();
}
