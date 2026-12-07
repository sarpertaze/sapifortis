import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { fixtureServer, until } from '../tests/browser-fixture.mjs';
import { connectCdp, evaluateCdp as evaluate, launchPackagedFixture } from '../tests/packaged-fixture.mjs';

const [executableArg, outputArg, label, foregroundArg] = process.argv.slice(2);
assert.ok(executableArg && outputArg && ['baseline', 'candidate'].includes(label),
  'Use node benchmarks/v1-automatic.mjs <Sapifortis.exe> <output.json> baseline|candidate.');
const executable = await realpath(executableArg);
const output = resolve(outputArg);
assert.match(executable, /[\\/]Sapifortis\.exe$/i);
const fixture = await fixtureServer();
const exec = promisify(execFile);
const power = await exec('powercfg.exe', ['/getactivescheme'], { windowsHide: true }).then(value => value.stdout.trim(), () => null);
const helper = (name) => fileURLToPath(new URL(name, import.meta.url));
const sampleCount = 5;
const period = 700;
const settle = 3_000;
const foreground = foregroundArg === '--strict-foreground';
assert.ok(!foregroundArg || foreground || foregroundArg === '--visible-only', 'Unknown foreground observation mode.');
let browser;

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const capture = `window.sapifortis?.getState().then(state => ({
  aiEnabled: state.ai?.enabled ?? null,
  language: state.settings.language,
  policy: state.settings.memoryMode,
  pressure: state.memory?.pressure ?? null,
  shellSizeCss: [innerWidth, innerHeight],
  windowVisible: state.windowVisible,
  active: state.activeTabId,
  tabs: state.tabs.map(tab => ({ id: tab.id, url: tab.url, loading: tab.loading,
    discarded: tab.discarded, error: tab.error }))
}))`;

function quantify(samples) {
  const memory = (key) => {
    const values = samples.map(row => row.processes.reduce((sum, process) => sum + process[key], 0) / 2 ** 20).sort((a, b) => a - b);
    return { min: values[0], median: values[Math.floor(values.length / 2)], max: values.at(-1) };
  };
  const first = samples[0];
  const last = samples.at(-1);
  const id = (row) => `${row.pid}:${row.creationUtc}`;
  const start = new Map(first.processes.map(process => [id(process), process.cpu100ns]));
  const sameProcesses = start.size === last.processes.length && last.processes.every(process => start.has(id(process)));
  const cpuSeconds = sameProcesses ? last.processes.reduce((sum, process) => sum + process.cpu100ns - start.get(id(process)), 0) / 1e7 : null;
  return {
    workingSetMiB: memory('workingSet'), privateResidentMiB: memory('privateResident'), privateCommitMiB: memory('privateCommit'),
    cpuSingleLogicalProcessorPercent: cpuSeconds === null ? null : cpuSeconds / (last.startElapsedMs - first.startElapsedMs) * 1e5,
    gpuProcessCount: Math.max(...samples.map(row => row.processes.filter(process => process.type === 'gpu-process').length)),
    sampledInferenceWorkers: samples.flatMap(row => row.processes).filter(process => /^sapifortis-ai\.exe$/i.test(process.imageName)).length,
    foregroundAllSamples: foreground ? samples.every(row => row.foregroundAtStart && row.foregroundAtEnd) : null,
    missingCounterRows: samples.reduce((sum, row) => sum + row.missingPids.length, 0),
  };
}

async function measure(shell, workload, expected) {
  const before = await evaluate(shell, capture);
  assert.equal(before.aiEnabled, false);
  if (foreground) assert.equal(before.windowVisible, true);
  assert.equal(before.tabs.filter(tab => tab.url).length, expected);
  const observation = foreground ? ['-WatchForeground', '-StrictForeground',
    '-TargetStartUtc', new Date(Date.now() + settle + 2_000).toISOString(), '-ExpectedExecutable', browser.executable,
    '-OwnedDirectory', browser.profile, '-Port', String(browser.port)] : [];
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', helper('./browser-process-sample.ps1'),
    '-RootId', String(browser.pid), '-Samples', String(sampleCount), '-DelayMilliseconds', String(period),
    '-SettleMilliseconds', String(settle), ...observation], { timeout: 30_000, windowsHide: true });
  const samples = JSON.parse(stdout);
  assert.equal(samples.length, sampleCount);
  const after = await evaluate(shell, capture);
  if (foreground) assert.equal(after.windowVisible, true);
  assert.equal(after.tabs.filter(tab => tab.url).length, expected);
  assert.ok(after.tabs.every(tab => !tab.error && !tab.loading));
  const summary = quantify(samples);
  assert.equal(summary.sampledInferenceWorkers, 0);
  return { workload, before, after, summary, samples };
}

async function openPage(shell, port, url, first) {
  const begin = performance.now();
  const action = first ? { type: 'navigate', input: url } : { type: 'tabs:new', url };
  const result = await evaluate(shell, `window.sapifortis.invoke(${JSON.stringify(action)})`);
  assert.ok(result.ok, result.message);
  const tab = await until(async () => {
    const state = await evaluate(shell, capture);
    const active = state.tabs.find(tab => tab.id === state.active);
    return active?.url === url && !active.loading && !active.error ? active : null;
  }, 'fixture page ready');
  const active = await until(() => browser.target(url), 'active fixture CDP target');
  const link = connectCdp(active.webSocketDebuggerUrl, port);
  try {
    const ready = await until(async () => {
      const state = await evaluate(link, `({ complete: document.readyState === 'complete', visible: !document.hidden,
        marker: document.querySelector('article h1')?.textContent, css: [innerWidth, innerHeight],
        paintMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null })`);
      return state.complete && (!foreground || state.visible) && state.marker ? state : undefined;
    }, 'foreground fixture document');
    return { tab: tab.id, url, readyMs: performance.now() - begin, ...ready };
  } finally { link.close(); }
}

try {
  const hashes = { exe: await digest(executable), asar: await digest(join(dirname(executable), 'resources', 'app.asar')) };
  browser = await launchPackagedFixture(executable);
  const { port, root, shell, runtime } = browser;
  try {
    await until(async () => {
      const observed = await evaluate(shell, capture).catch(() => null);
      return observed?.windowVisible && observed.tabs.length;
    }, 'initial visible shell state');
    const startupMs = performance.now() - browser.started;
    const rows = [await measure(shell, 'Home, zero website tabs', 0)];
    const navigation = [await openPage(shell, port, `${fixture.origin}/v1-fixture/1`, true)];
    rows.push(await measure(shell, 'One local website tab', 1));
    for (let index = 2; index <= 6; index++) navigation.push(await openPage(shell, port, `${fixture.origin}/v1-fixture/${index}`, false));
    rows.push(await measure(shell, 'Six local same-origin website tabs', 6));
    const tabSwitches = [];
    for (const destination of [navigation[0], navigation[5], navigation[0]]) {
      const from = performance.now();
      const result = await evaluate(shell, `window.sapifortis.invoke(${JSON.stringify({ type: 'tabs:select', id: destination.tab })})`);
      assert.ok(result.ok);
      const page = await until(() => browser.target(destination.url), 'selected fixture target');
      const pageCdp = connectCdp(page.webSocketDebuggerUrl, port);
      try { await until(() => evaluate(pageCdp, `${foreground ? '!document.hidden && ' : ''}document.readyState === "complete"`), 'ready selected fixture'); }
      finally { pageCdp.close(); }
      tabSwitches.push(performance.now() - from);
    }
    const system = await root.send('SystemInfo.getInfo').then(value => ({ devices: value.gpu.devices, featureStatus: value.gpu.featureStatus }), () => null);
    if (foreground) assert.ok(rows.every(row => row.summary.foregroundAllSamples), 'A workload was not foreground for every sample.');
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify({ label, executable, hashes, runtime, startupMs,
      host: { windows: release(), cpu: cpus()[0]?.model, logicalProcessors: cpus().length, ramBytes: totalmem(), power },
      method: `Fresh disposable profile, one launch for this build, same loopback HTML. ${sampleCount} samples at ${period} ms after a ${foreground ? settle + 2_000 : settle} ms scheduled settle. ${foreground ? 'Windows foreground was checked without restoring focus.' : 'Browser window visibility was recorded. OS foreground was uncontrolled.'} OS file cache and host load were left as found. CPU is relative to one logical processor. Working-set sums may include shared pages. GPU feature status is diagnostic; activity was not measured.`,
      navigation, tabSwitches, rows, system, fixtureRequests: fixture.requests.length }, null, 2) + '\n');
    console.log(JSON.stringify({ label, hashes, startupMs, rows: rows.map(({ workload, summary }) => ({ workload, summary })), tabSwitches }));
  } finally { shell.close(); }
} finally {
  await browser?.close();
  await fixture.close();
}
