import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { release, totalmem } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserPaths, launchBrowser, pageSession, prepareSapifortis, until } from './browser.mjs';
import { startFixtures } from './fixtures.mjs';

assert.equal(process.platform, 'win32');
const flag = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const output = resolve(flag('out') ?? 'evidence/benchmarks/brave-fixed-working-set.json');
const name = flag('browser') ?? 'brave';
assert.ok(name === 'brave' || name === 'sapifortis', 'The fixed comparison accepts Brave or Sapifortis');
const binary = name === 'sapifortis' ? flag('sapifortis-exe') : browserPaths.brave;
assert.ok(binary, 'Supply the exact unpacked Sapifortis executable');
const sampler = fileURLToPath(new URL('./memory-samples.ps1', import.meta.url));

async function fileHash(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function captureSamples(pid, started) {
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-File', sampler,
    '-RootProcessId', String(pid), '-StabilizedAtMs', String(started)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (data) => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', (data) => { stderr += data; });
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error(`Windows working-set sampling failed: ${stderr}`);
  return stdout.trim().split(/\r?\n/u).map((line) => JSON.parse(line));
}

const fixtures = await startFixtures(10);
let browser;
try {
  const prelaunch = performance.now();
  browser = await launchBrowser(name, binary, fixtures.urls[0]);
  const app = name === 'sapifortis';
  const { invoke } = app ? await prepareSapifortis(browser) : {};
  const tabs = [];
  for (let index = 0; index < fixtures.urls.length; index++) {
    const url = fixtures.urls[index];
    if (index > 0 && app) await invoke('browser.open', { url });
    if (index > 0 && !app) await browser.connection.call('Target.createTarget', { url, background: false });
    const page = await pageSession(browser, (target) => target.url === url);
    const evaluation = () => browser.connection.evaluate(page.sessionId,
      '({ready:document.readyState,title:document.title,marker:document.body?.dataset.marker,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,visibility:document.visibilityState})');
    const observed = await until(evaluation, (value) => value?.ready === 'complete' && value.marker === `fixture-${index + 1}`,
      `Fixture ${index + 1} never rendered`);
    tabs.push({ url, observed, target: page.target.targetId, session: page.sessionId });
  }
  const active = tabs.at(-1);
  if (!app) await browser.connection.call('Target.activateTarget', { targetId: active.target });
  const stateAtStart = await browser.connection.evaluate(active.session, '({url:location.href,visibility:document.visibilityState})');
  assert.equal(stateAtStart.visibility, 'visible');
  const start = Date.now();
  console.log(`${name}: ten documents rendered; sampling private working set at 120–132 seconds.`);
  const samples = await captureSamples(browser.child.pid, start);
  const still = (await browser.connection.call('Target.getTargets')).targetInfos;
  const retained = tabs.filter((tab) => still.some((item) => item.targetId === tab.target && item.url === tab.url)).length;
  const last = await browser.connection.evaluate(active.session, '({url:location.href,visibility:document.visibilityState})');
  const allOwned = samples.length === 7 && samples.every(({ foregroundOwned, privateWorkingSetBytes, measuredProcesses }) =>
    foregroundOwned && measuredProcesses > 0 && privateWorkingSetBytes > 0);
  const sorted = (key) => samples.map((sample) => sample[key]).sort((a, b) => a - b);
  const median = (key) => samples.length === 7 ? sorted(key)[3] : null;
  const report = {
    protocol: 'ten controlled loopback origins; foreground working set at 120, 122, 124, 126, 128, 130 and 132 seconds',
    date: new Date(start).toISOString(), browser: name, executable: resolve(binary), executableSha256: await fileHash(binary),
    chromium: browser.version, machine: { windows: release(), ramBytes: totalmem(), logicalProcessors: browser.machineConcurrency },
    cache: 'new disposable profile; fixture responses use no-store', transport: 'loopback HTTP; no external fixture requests',
    initialTenReadyMs: Math.round(performance.now() - prelaunch - (Date.now() - start)),
    activeAtStart: stateAtStart, activeAtEnd: last, retained, tabs: tabs.map(({ url, observed }) => ({ url, observed })),
    medianPrivateWorkingSetBytes: median('privateWorkingSetBytes'), medianTotalWorkingSetBytes: median('totalWorkingSetBytes'),
    medianPrivateCommitBytes: median('privateCommitBytes'), qualified: allOwned && retained === 10 && last.visibility === 'visible', samples,
  };
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ output, qualified: report.qualified,
    privateWorkingSetMiB: report.medianPrivateWorkingSetBytes / 1048576, retained, samples: samples.length }));
  if (!report.qualified) process.exitCode = 2;
} finally {
  fixtures.close();
  await browser?.close();
}
