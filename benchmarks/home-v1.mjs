import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { active, delay, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until } from '../tests/browser-fixture.mjs';

const build = process.argv[2];
if (build !== 'before' && build !== 'after') throw Error('Use node benchmarks/home-v1.mjs before|after with the corresponding source build.');

const shellHtml = await readFile('dist/shell/renderer.html', 'utf8');
const shellEntry = shellHtml.match(/<script[^>]* src="([^" ]+\.js)"/)?.[1];
assert.ok(shellEntry, 'Production renderer entry');
const sha256 = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
const sourceBuild = {
  main: await sha256('dist/main/index.cjs'),
  preload: await sha256('dist/preload/index.cjs'),
  renderer: await sha256(path.join('dist/shell', shellEntry)),
};
const fixture = await fixtureServer();
const profiles = [];
const launches = [];
const rows = [];
let browser;

function summarize(samples) {
  const ordered = samples.toSorted((left, right) => left - right);
  return { min: ordered[0], median: ordered[Math.floor(ordered.length / 2)], max: ordered.at(-1) };
}

async function observation(label) {
  const samples = [];
  for (let index = 0; index < 3; index++) {
    await delay(750);
    const metrics = await browser.app.evaluate(({ app }) => app.getAppMetrics());
    samples.push({
      workingSet: metrics.reduce((sum, process) => sum + process.memory.workingSetSize, 0) / 1024,
      privateCommit: metrics.every((process) => Number.isFinite(process.memory.privateBytes))
        ? metrics.reduce((sum, process) => sum + process.memory.privateBytes, 0) / 1024 : null,
      processes: metrics.length,
    });
  }
  const row = {
    label, tabs: (await state(browser.shell)).tabs.length,
    workingSetMiB: summarize(samples.map(({ workingSet }) => workingSet)),
    privateCommitMiB: samples.every(({ privateCommit }) => privateCommit !== null)
      ? summarize(samples.map(({ privateCommit }) => privateCommit)) : null,
    processes: summarize(samples.map(({ processes }) => processes)),
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}

try {
  for (let run = 0; run < 3; run++) {
    const profile = await disposableDirectory('benchmark');
    profiles.push(profile);
    const start = performance.now();
    browser = await launchBrowser(profile);
    launches.push(performance.now() - start);
    if (run < 2) await browser.app.close();
  }
  const snapshot = await state(browser.shell);
  const runtime = await browser.app.evaluate(({ screen, app }) => ({
    electron: process.versions.electron, chromium: process.versions.chrome,
    scale: screen.getPrimaryDisplay().scaleFactor,
    sandboxDisabled: app.commandLine.hasSwitch('no-sandbox'),
  }));
  assert.equal(runtime.sandboxDisabled, false);
  await observation('Fresh default Home');

  for (let count = 1; count <= 20; count++) {
    const target = `${fixture.origin}/v1-benchmark-${count}`;
    const result = await invoke(browser.shell, count === 1
      ? { type: 'navigate', input: target } : { type: 'tabs:new', url: target });
    assert.equal(result.ok, true, result.message);
    await until(async () => {
      const current = active(await state(browser.shell));
      return current?.url === target && !current.loading && !current.error;
    }, `benchmark tab ${count}`);
    if ([1, 5, 10, 20].includes(count)) await observation(`${count} loaded loopback fixture tab(s)`);
  }

  if (build === 'after') {
    await browser.app.close();
    const profile = await disposableDirectory('benchmark');
    profiles.push(profile);
    browser = await launchBrowser(profile);
    const { shell } = browser;
    const action = async (value) => {
      const result = await invoke(shell, value);
      assert.equal(result.ok, true, result.message ?? value.type);
    };
    assert.equal((await state(shell)).ai.enabled, false);
    await action({ type: 'settings', patch: { showAiHome: true, homeShowWidgets: false } });
    await observation('AI off, widgets off');
    await action({ type: 'ai:settings', patch: { enabled: true, onboarded: true } });
    await observation('AI enabled and idle, widgets off');
    const home = shell.getByRole('main', { name: 'Sapifortis Home' });
    await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
    await observation('AI mode visible, no installed models');
    await home.getByRole('button', { name: 'Web Search', exact: true }).first().click();
    await action({ type: 'widgets', widgets: ['clock', 'notes', 'ai-status'].map(id => ({ id, visible: true, span: 1 })) });
    await action({ type: 'settings', patch: { homeShowWidgets: true } });
    await home.locator('.home-widgets .widget').first().waitFor();
    await observation('Clock, notes and AI status widgets, no installed models');
  }

  const report = {
    build, sourceBuild, runtime, defaultMemoryProfile: snapshot.settings.memoryMode,
    host: { os: os.release(), cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, ramGiB: os.totalmem() / 2 ** 30 },
    startToShellMs: summarize(launches), rows,
    method: 'Three fresh, isolated profiles, warm OS caches, Playwright attached, default performance settings. Startup ends at trusted shell and browser state readiness. The third fresh run supplies three samples per row, 750 ms apart, from Electron getAppMetrics. Same-origin loopback article fixture. Working-set sums may count shared pages more than once. Windows private commit includes pages that need not be resident. This run uses no installed model.',
  };
  const evidence = path.join('evidence', 'v1.0.0');
  await mkdir(evidence, { recursive: true });
  await writeFile(path.join(evidence, `performance-${build}.json`), JSON.stringify(report, null, 2) + '\n');
  console.log('Startup to shell (ms)', report.startToShellMs, 'engine', runtime);
} finally {
  await browser?.app.close().catch(() => undefined);
  await fixture.close();
  for (const profile of profiles) await removeDisposable(profile);
}
