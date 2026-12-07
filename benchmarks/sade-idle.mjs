import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { delay, disposableDirectory, invoke, launchBrowser, removeDisposable, state } from '../tests/browser-fixture.mjs';

const mode = process.argv[2];
assert.ok(['baseline', 'candidate'].includes(mode), 'Use node benchmarks/sade-idle.mjs baseline|candidate.');
const profiles = [];
const rows = [];
const summarize = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  return { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) };
};
const modes = mode === 'baseline'
  ? [{ label: 'baseline' }]
  : [
    { label: 'default SADE preference / Chromium fallback', settings: { downloadEngine: 'sade', downloadLimitKiB: 0 } },
    { label: 'explicit Legacy', settings: { downloadEngine: 'legacy', downloadLimitKiB: 0 } },
    { label: 'explicit Legacy with 512 KiB/s selected, no download', settings: { downloadEngine: 'legacy', downloadLimitKiB: 512 } },
  ];

try {
  for (const { label, settings } of modes) {
    const profile = await disposableDirectory('benchmark');
    profiles.push(profile);
    const { app: fixture, shell } = await launchBrowser(profile);
    try {
      if (settings) {
        const result = await invoke(shell, { type: 'settings', patch: settings });
        assert.equal(result.ok, true, result.message);
      }
      assert.equal((await state(shell)).downloads.length, 0);
      await delay(2_000);
      const samples = [];
      for (let count = 0; count < 5; count++) {
        if (count) await delay(600);
        samples.push(await fixture.evaluate(({ app }) => ({
          timeMs: performance.now(),
          processes: app.getAppMetrics().map(({ pid, type, creationTime, cpu, memory }) => ({
            pid, type, creationTime, cpuSeconds: cpu.cumulativeCPUUsage ?? null,
            workingSetMiB: memory.workingSetSize / 1024,
            privateCommitMiB: typeof memory.privateBytes === 'number' ? memory.privateBytes / 1024 : null,
          })),
        })));
      }
      const elapsed = (samples.at(-1).timeMs - samples[0].timeMs) / 1_000;
      const initial = new Map(samples[0].processes.map(process => [`${process.pid}:${process.creationTime}`, process.cpuSeconds]));
      const final = samples.at(-1).processes;
      const cumulativeAvailable = final.length === initial.size && final.every(process =>
        Number.isFinite(initial.get(`${process.pid}:${process.creationTime}`)) && Number.isFinite(process.cpuSeconds));
      const cpuSeconds = cumulativeAvailable ? final.reduce((sum, process) =>
        sum + process.cpuSeconds - initial.get(`${process.pid}:${process.creationTime}`), 0) : null;
      const workingSetMiB = summarize(samples.map(({ processes }) => processes.reduce((sum, row) => sum + row.workingSetMiB, 0)));
      const privateCommitMiB = samples.every(({ processes }) => processes.every(row => row.privateCommitMiB !== null))
        ? summarize(samples.map(({ processes }) => processes.reduce((sum, row) => sum + row.privateCommitMiB, 0))) : null;
      rows.push({ label, elapsedSeconds: elapsed, workingSetMiB, privateCommitMiB,
        cpuSingleLogicalProcessorPct: cpuSeconds === null ? null : cpuSeconds / elapsed * 100, samples });
      console.log(JSON.stringify({ label, workingSetMiB, privateCommitMiB, cpuSingleLogicalProcessorPct: rows.at(-1).cpuSingleLogicalProcessorPct }));
    } finally { await fixture.close(); }
  }
  const description = 'One fresh disposable Electron profile per row with empty Downloads, two-second warm idle, five samples approximately 600 ms apart. Retained Windows process-tree working-set sum can count shared pages more than once. Private commit is reported independently. Stable process CPU seconds divided by wall-clock seconds are reported in units of one logical processor. Windows wakeups and network traffic are not instrumented. Differences are diagnostic and do not isolate scheduler overhead.';
  const main = await readFile('dist/main/index.cjs');
  const evidence = path.join('evidence', 'sade-20261206');
  await mkdir(evidence, { recursive: true });
  await writeFile(path.join(evidence, `idle-${mode}.json`), JSON.stringify({
    mode, buildMainSha256: createHash('sha256').update(main).digest('hex'), description, rows,
  }, null, 2) + '\n');
} finally {
  for (const profile of profiles) await removeDisposable(profile);
}
