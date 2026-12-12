import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { browserPaths, launchBrowser, pageSession, prepareSapifortis, until } from './browser.mjs';
import { controlledStories, startFixtures } from './fixtures.mjs';

const publicSuites = [
  { id: 'speedometer_3.1', url: 'https://browserbench.org/Speedometer3.1/', budget: 210000, hiddenBudget: 35000,
    workload: 'TodoMVC-JavaScript-ES6-Webpack, one iteration',
    ready: '!!window.benchmarkClient',
    score: 'window.benchmarkClient?.metrics?.Score?.mean ?? window.benchmarkClient?.metrics?.Score?.values?.[0]',
    diagnostic: '({runningClient:!!window.benchmarkClient,score:window.benchmarkClient?.metrics?.Score?.mean,metricCount:Object.keys(window.benchmarkClient?.metrics ?? {}).length})',
    parameters: { iterationCount: '1', developerMode: '', suites: 'TodoMVC-JavaScript-ES6-Webpack', startAutomatically: '' },
    crossbench: ['--iterations=1', '--stories=TodoMVC-JavaScript-ES6-Webpack'] },
  { id: 'jetstream_2.2', url: 'https://chromium-workloads.web.app/jetstream/v2.2/', budget: 85000, hiddenBudget: 40000, workload: 'richards',
    ready: 'typeof JetStream !== "undefined" && typeof JetStream.start === "function" && document.querySelectorAll("#results > .benchmark").length > 0', start: 'JetStream.start()',
    setup: '(() => { JetStream.benchmarks = JetStream.benchmarks.filter(test => test.name === "richards" || test.plan?.name === "richards"); return JetStream.benchmarks.length; })()',
    score: 'document.querySelector("#result-summary.done") ? JetStream.benchmarks[0]?.score : undefined',
    diagnostic: '({done:!!document.querySelector("#result-summary.done"),score:globalThis.JetStream?.benchmarks?.[0]?.score,benchmarkCount:globalThis.JetStream?.benchmarks?.length})',
    crossbench: ['--stories=richards'] },
  { id: 'motionmark_1.3', url: 'https://chromium-workloads.web.app/motionmark/v1.3/MotionMark/developer.html', budget: 120000, hiddenBudget: 65000, workload: 'Multiply',
    ready: 'document.readyState === "complete" && !!window.benchmarkController && !!window.benchmarkRunnerClient && !!document.querySelector(".tree input[type=checkbox]") && !document.querySelector("#frame-rate-detection span")',
    setup: `(() => {
      const label = [...document.querySelectorAll('.tree label.tree-label')].find(node => node.textContent.trim() === 'Multiply');
      const inputs = label ? [...label.closest('li').querySelectorAll('input[type=checkbox]')] : [];
      for (const input of inputs) if (!input.checked) input.click();
      return inputs.filter(input => input.checked).length;
    })()`, start: 'window.benchmarkController.startBenchmark()',
    score: `(() => {
      // The vendor results getter caches an empty calculation if it is read during the run.
      if (!document.body.classList.contains('showing-results')) return;
      const result = window.benchmarkRunnerClient?.results;
      return result?.results?.[0]?.score;
    })()`,
    diagnostic: `(() => {
      const result = window.benchmarkRunnerClient?.results;
      const done = document.body.classList.contains('showing-results');
      return {done, completedIterations:result?._iterationsSamplers?.length,
        frameRateDetecting:!!document.querySelector('#frame-rate-detection span'),
        checkedControls:[...document.querySelectorAll('.tree input[type=checkbox]:checked')].length};
    })()`,
    crossbench: ['--stories=Multiply'] },
];

const cases = [...publicSuites, ...controlledStories];
const flag = (key) => process.argv.find((argument) => argument.startsWith(`--${key}=`))?.slice(key.length + 3);
const selected = (flag('browser') ?? 'sapifortis,chrome,edge,brave').split(',');
const chosenCases = new Set((flag('cases') ?? cases.map(({ id }) => id).join(',')).split(','));
const output = resolve(flag('out') ?? `evidence/benchmarks/campaign-${new Date().toISOString().replace(/[:.]/gu, '-')}`);
const mode = flag('adapter') ?? 'cdp';
const exactSapifortis = flag('sapifortis-exe');
assert.ok(mode === 'cdp' || mode === 'crossbench', 'Select cdp or crossbench');
assert.ok(selected.every((name) => name === 'sapifortis' || Object.hasOwn(browserPaths, name)), 'Unknown browser');
assert.ok([...chosenCases].every((id) => cases.some((entry) => entry.id === id)), 'Unknown scenario');
assert.equal(new Set(selected).size, selected.length, 'Select each browser once');
await mkdir(output, { recursive: true });
const fixtures = await startFixtures(controlledStories.length);
const statuses = [];
let braveEngineVersion;

function sameDestination(raw, expected) {
  if (!raw) return false;
  const actual = new URL(raw);
  const normalized = (path) => path.replace(/\/$/u, '') || '/';
  const query = (params) => [...params].sort(([key, value], [otherKey, otherValue]) =>
    key.localeCompare(otherKey) || value.localeCompare(otherValue));
  return actual.origin === expected.origin && normalized(actual.pathname) === normalized(expected.pathname) &&
    JSON.stringify(query(actual.searchParams)) === JSON.stringify(query(expected.searchParams));
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function cdpRun(name, executable, suite) {
  const fixtureIndex = controlledStories.indexOf(suite);
  const destination = new URL(fixtureIndex < 0 ? suite.url : fixtures.urls[fixtureIndex]);
  if (suite.parameters) destination.search = new URLSearchParams(suite.parameters);
  const start = performance.now();
  const initial = name === 'sapifortis' ? fixtures.urls[0] : destination.href;
  const browser = await launchBrowser(name, executable, initial, { headless: true });
  let instrument = { version: browser.version, targetUrl: destination.href };
  let evaluate;
  try {
    const viewport = { x: 0, y: 0, width: 1280, height: 720 };
    const app = name === 'sapifortis' ? await prepareSapifortis(browser, viewport, initial) : undefined;
    if (app && destination.href !== initial) await app.invoke('browser.navigate', { url: destination.href });
    const website = await pageSession(browser, ({ url }) => sameDestination(url, destination));
    if (!app) await browser.connection.call('Target.activateTarget', { targetId: website.target.targetId });
    evaluate = (script) => browser.connection.evaluate(website.sessionId, script);
    if (app && suite.operation) {
      await until(() => app.invoke('browser.state'), (state) => sameDestination(state.url, destination) && !state.loading,
        'The hidden Sapifortis fixture did not finish navigation.');
    }
    if (app) {
      await app.invoke('browser.viewport', viewport);
    }
    const geometry = await until(() => evaluate('({width:innerWidth,height:innerHeight,visibility:document.visibilityState})'),
      (value) => value.width > 0 && value.height > 0, 'The target website had no nonzero viewport.', 5000);
    const nativeWindowVisible = (await app?.invoke('browser.state'))?.windowVisible;
    if (app && nativeWindowVisible !== false) throw new Error('The packaged build did not confirm a hidden benchmark window.');
    instrument = { ...instrument, targetUrl: website.target.url, geometry, nativeWindowVisible,
      windowMode: app ? 'hidden Sapifortis BaseWindow' : 'Chromium headless' };
    if (suite.operation) {
      await until(() => evaluate('typeof window.runBenchmark'), (actual) => actual === 'function', 'Fixture functions did not initialize');
      const result = await evaluate(`window.runBenchmark(${JSON.stringify(suite.operation)})`);
      assert.ok(Number.isFinite(result.durationMs));
      return { ...instrument, outcome: 'passed', result, elapsedMs: Math.round(performance.now() - start) };
    }
    await until(() => evaluate(suite.ready), Boolean, 'BrowserBench engine did not initialize', 20000);
    if (suite.setup && await evaluate(suite.setup) !== 1) throw new Error('The pinned BrowserBench substory did not select exactly one workload.');
    if (suite.start) await evaluate(`(() => { ${suite.start}; return true; })()`);
    const result = await until(() => evaluate(suite.score), (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
      'BrowserBench did not produce a finite published score', app ? suite.hiddenBudget : suite.budget);
    return { ...instrument, outcome: 'passed', result: { score: result }, elapsedMs: Math.round(performance.now() - start) };
  } catch (error) {
    const vendor = suite.diagnostic && evaluate ? await evaluate(suite.diagnostic).catch(() => undefined) : undefined;
    return { ...instrument, outcome: 'blocked', reason: error.message, cause: error.cause?.message,
      vendor, elapsedMs: Math.round(performance.now() - start) };
  } finally {
    await browser.close();
  }
}

async function crossbenchRun(name, executable, suite, target) {
  const cli = flag('crossbench') ?? join(process.env.LOCALAPPDATA, 'Crossbench', '.venv', 'Scripts', 'crossbench.exe');
  await access(cli);
  const cache = resolve('.cache', 'benchmark-crossbench');
  await mkdir(cache, { recursive: true });
  const args = [suite.operation ? 'loading' : suite.id, `--out-dir=${target}`,
    `--cache-dir=${cache}`, '--repeat=1', '--headless', '--env-validation=warn'];
  if (name === 'brave') {
    if (!braveEngineVersion) {
      const probe = await launchBrowser(name, executable, fixtures.urls[0], { headless: true });
      try {
        braveEngineVersion = /^Chrome\/(\d+\.\d+\.\d+\.\d+)$/u.exec(probe.version.product)?.[1];
        if (!braveEngineVersion) throw new Error('Brave did not expose its exact Chromium version through the headless preflight.');
      } finally { await probe.close(); }
    }
    const config = join(output, 'brave.browser.json');
    await writeFile(config, JSON.stringify({ browsers: { brave: { browser: executable, browser_type: 'chromium',
      version: braveEngineVersion } } }, null, 2));
    args.push(`--browser-config=${config}`);
  } else args.push(`--browser=${name}-stable`);
  if (process.argv.includes('--dry-run')) args.push('--dry-run');
  if (suite.operation) {
    const fixtureIndex = controlledStories.indexOf(suite);
    const url = new URL(fixtures.urls[fixtureIndex]);
    url.searchParams.set('auto', suite.operation);
    const pageConfig = join(output, `${suite.id}.page.json`);
    await writeFile(pageConfig, JSON.stringify({ pages: { [suite.id]: [{ action: 'get', url: url.href, ready_state: 'complete' },
      { action: 'wait', duration: '1s' }] } }, null, 2));
    args.push(`--page-config=${pageConfig}`);
  } else {
    if (suite.id === 'speedometer_3.1') args.push('--official');
    args.push(...suite.crossbench);
  }
  const child = spawn(cli, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { log += text; });
  const timer = setTimeout(() => {
    if (child.exitCode !== null || !child.pid) return;
    const stopper = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    stopper.on('error', () => child.kill());
  }, suite.budget ?? 90000);
  try {
    const [code] = await once(child, 'close');
    await writeFile(`${target}.log`, log);
    const dryRun = process.argv.includes('--dry-run');
    const native = code === 0 && !dryRun ? JSON.parse(await readFile(join(target, 'status.json'), 'utf8')) : undefined;
    const done = native?.status === 'DONE' && native.runs?.success === 1 && native.runs?.failed === 0;
    return { outcome: code === 0 && dryRun ? 'configured' : done ? 'completed' : 'blocked',
      exitCode: code, command: args, evidence: `${target}.log`, braveEngineVersion: name === 'brave' ? braveEngineVersion : undefined };
  } finally { clearTimeout(timer); }
}

try {
  for (const name of selected) {
    const binary = name === 'sapifortis' ? exactSapifortis : browserPaths[name];
    const binarySha256 = binary ? await digest(binary).catch(() => undefined) : undefined;
    for (const id of chosenCases) {
      const suite = cases.find((entry) => entry.id === id);
      const base = { id: suite.id, browser: name, adapter: mode, executable: binary, executableSha256: binarySha256,
        workload: suite.workload ?? suite.label };
      const target = join(output, `${name}-${suite.id}`);
      try {
        if (!binary) throw new Error('Provide --sapifortis-exe with the exact unpacked release candidate.');
        if (name === 'sapifortis' && mode === 'crossbench') throw new Error('Sapifortis requires its separate trusted shell and CDP page adapter.');
        const observed = mode === 'cdp' ? await cdpRun(name, binary, suite) : await crossbenchRun(name, binary, suite, target);
        statuses.push({ ...base, ...observed });
        console.log(`${name} ${suite.id}: ${observed.outcome}`);
      } catch (error) {
        statuses.push({ ...base, outcome: 'blocked', reason: error.message, cause: error.cause?.message });
        console.log(`${name} ${suite.id}: blocked (${error.message})`);
      }
      await writeFile(join(output, 'results.json'), `${JSON.stringify({ mode, startedCases: statuses.length, results: statuses }, null, 2)}\n`);
    }
  }
  if (statuses.some(({ outcome }) => outcome === 'blocked')) process.exitCode = 2;
} finally {
  fixtures.close();
}
