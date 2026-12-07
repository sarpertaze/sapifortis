import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  active, delay, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until,
} from '../tests/browser-fixture.mjs';

const loops = 3;
const fixture = await fixtureServer();
const profiles = [];
const times = { fresh: [], reused: [] };
const observations = [];
let browser;
const median = (entries) => entries.toSorted((a, b) => a - b)[Math.floor(entries.length / 2)];
const range = (values) => ({ median: median(values), min: Math.min(...values), max: Math.max(...values) });

async function profile() {
  const directory = await disposableDirectory('benchmark');
  profiles.push(directory);
  return directory;
}

async function run(directory, group) {
  const begin = performance.now();
  browser = await launchBrowser(directory);
  times[group].push(performance.now() - begin);
  assert.equal(await browser.app.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox')), false);
  return browser;
}

async function sample(label) {
  const metrics = () => browser.app.evaluate(({ app }) => app.getAppMetrics());
  await metrics();
  const measured = [];
  for (let sample = 0; sample < loops; sample++) {
    await delay(700);
    const processes = await metrics();
    measured.push({
      cpu: processes.reduce((sum, process) => sum + process.cpu.percentCPUUsage, 0),
      memoryMiB: processes.reduce((sum, process) => sum + process.memory.workingSetSize, 0) / 1024,
      privateMiB: processes.every((process) => Number.isFinite(process.memory.privateBytes))
        ? processes.reduce((sum, process) => sum + process.memory.privateBytes, 0) / 1024 : null,
      processes: processes.length,
      sandboxed: processes.filter((process) => process.sandboxed).length,
    });
  }
  observations.push({
    label, tabs: (await state(browser.shell)).tabs.length,
    workingSetMiB: range(measured.map((item) => item.memoryMiB)),
    privateCommitMiB: measured.every((item) => item.privateMiB !== null)
      ? range(measured.map((item) => item.privateMiB)) : null,
    cpuPercent: range(measured.map((item) => item.cpu)),
    processes: range(measured.map((item) => item.processes)),
    sandboxedProcesses: range(measured.map((item) => item.sandboxed)),
  });
  console.log(label, JSON.stringify(observations.at(-1)));
}

async function action(value) {
  const result = await invoke(browser.shell, value);
  assert.equal(result.ok, true, result.message || value.type);
}

try {
  let persisted;
  for (let iteration = 0; iteration < loops; iteration++) {
    persisted = await profile();
    await run(persisted, 'fresh');
    await browser.app.close();
  }
  for (let iteration = 0; iteration < loops; iteration++) {
    await run(persisted, 'reused');
    if (iteration < loops - 1) await browser.app.close();
  }
  await sample('Default Home, static Matrix');
  await action({ type: 'settings', patch: { minimalHome: true } });
  await sample('Minimal Home');
  await action({ type: 'settings', patch: { minimalHome: false, animateBackground: true, motion: 'full' } });
  await sample('Visible animated Matrix');
  await action({ type: 'settings', patch: { animateBackground: false, motion: 'system' } });

  for (let count = 1; count <= 25; count++) {
    const target = `${fixture.origin}/benchmark-${count}`;
    await action(count === 1 ? { type: 'navigate', input: target } : { type: 'tabs:new', url: target });
    await until(async () => {
      const current = active(await state(browser.shell));
      return current?.url === target && !current.loading && !current.error;
    }, `benchmark tab ${count}`);
    if ([1, 5, 10, 25].includes(count)) await sample(`${count} loaded same-origin fixture tab(s)`);
  }
  const previous = await state(browser.shell);
  await browser.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  await action({ type: 'tabs:discard', id: previous.tabs[0].id });
  assert.equal((await state(browser.shell)).tabs[0].discarded, true);
  await action({ type: 'tabs:select', id: previous.tabs[0].id });
  await until(async () => !active(await state(browser.shell)).loading, 'discarded tab to reload');
  await sample('25 tabs after manually unloading and restoring one');
  for (const tab of (await state(browser.shell)).tabs.slice(1)) await action({ type: 'tabs:close', id: tab.id });
  await sample('Back to one tab after closing 24');

  const scale = await browser.app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
  const addon = createRequire(import.meta.url)('../native/sapifortis-core.node');
  const rules = await readFile('assets/filters/sapifortis-network.txt', 'utf8');
  const engine = await addon.compileFilters(rules);
  const rust = [];
  for (let run = 0; run < loops; run++) {
    const start = performance.now();
    for (let count = 0; count < 300; count++) {
      const target = count % 2 ? 'https://google-analytics.com/collect' : 'https://example.test/image.png';
      await engine.shouldBlock(target, 'https://example.test/', 'script', 'GET');
    }
    rust.push((performance.now() - start) / 300);
  }
  const report = {
    node: process.versions.node,
    runtime: await browser.app.evaluate(() => ({ electron: process.versions.electron, chromium: process.versions.chrome })),
    host: { platform: os.platform(), release: os.release(), logicalCpu: os.cpus().length, cpu: os.cpus()[0].model, totalMemoryGiB: os.totalmem() / 2 ** 30, scale },
    startToShellMs: { freshProfile: range(times.fresh), reusedProfile: range(times.reused) },
    windows: observations,
    nativeFilterMsPerDecision: range(rust),
    conditions: 'Three 700 ms samples per row, foreground application built in production mode from source with Playwright attached and security defaults. Same-origin loopback HTML pages. OS file caches were left warm. Working-set sums include shared pages. Windows private commit includes pages that need not be resident. CPU is percent of total logical CPU capacity. Native calls are sequential under desktop Node; timing includes the native async boundary. No comparison browser ran.',
  };
  await mkdir('test-results', { recursive: true });
  await writeFile(path.join('test-results', 'benchmark.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('Startup', report.startToShellMs, 'Native filter', report.nativeFilterMsPerDecision);
} finally {
  await browser?.app.close().catch(() => undefined);
  await fixture.close();
  for (const directory of profiles) await removeDisposable(directory).catch((error) => console.warn('Profile cleanup:', error.code));
}
