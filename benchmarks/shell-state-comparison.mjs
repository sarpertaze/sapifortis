import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { _electron } from 'playwright';
import { Vault } from '../src/main/vault.ts';
import { chromeUrl, delay, disposableDirectory, fixtureServer, invoke, removeDisposable, until } from '../tests/browser-fixture.mjs';

const execute = promisify(execFile);
const source = path.resolve(process.argv[2] ?? '.');
const output = path.resolve(process.argv[3] ?? 'evidence/shell-state/raw.json');
const sampler = fileURLToPath(new URL('./browser-process-sample.ps1', import.meta.url));
const sha256 = async (file) => createHash('sha256').update(await readFile(path.join(source, file))).digest('hex');
const median = (reported) => [...reported].sort((a, b) => a - b)[Math.floor(reported.length / 2)];
const settleMs = 8_000;
const sampleCount = 5;
const sampleIntervalMs = 700;
const records = { history: 5_000, bookmarks: 1_000, downloads: 250 };
const scenarios = ['clean', 'populated', 'populatedIpc'];
const requested = process.argv.slice(4);
assert.ok(requested.every((name) => [...scenarios, 'visibilityProbe'].includes(name)), 'Unknown shell benchmark scenario.');

function seedProfile(directory, origin) {
  const vault = new Vault(directory);
  try {
    const data = vault.load();
    const item = (name, id) => ({
      id: `${name}-${id}`, profile: 'shared',
      title: `Fixture ${name} ${id} ${'reference content '.repeat(9)}`,
      url: `${origin}/saved/${name}/${id}?reference=${'data'.repeat(16)}`,
    });
    data.history = Array.from({ length: records.history }, (_, id) => ({ ...item('history', id), visitedAt: 1_000_000 - id }));
    data.bookmarks = Array.from({ length: records.bookmarks }, (_, id) => ({ ...item('bookmark', id), folder: '', addedAt: id }));
    data.bookmarks[0].url = `${origin}/tab/0`;
    data.downloads = Array.from({ length: records.downloads }, (_, id) => ({
      id: `download-${id}`, profile: 'shared', filename: `fixture-${id}.pdf`, path: path.join(directory, `fixture-${id}.pdf`),
      received: 64, total: 64, status: 'completed', startedAt: id, speed: null, eta: null, canResume: false,
    }));
    vault.save(data);
  } finally {
    vault.close();
  }
}

async function inventory(app) {
  return app.evaluate(({ app: electron, BaseWindow, webContents }) => ({
    pid: process.pid,
    versions: { electron: process.versions.electron, chrome: process.versions.chrome },
    switches: Object.fromEntries(['no-sandbox', 'disable-site-isolation-trials', 'disable-gpu', 'ignore-certificate-errors']
      .map((name) => [name, electron.commandLine.hasSwitch(name)])),
    metrics: electron.getAppMetrics().map(({ pid, type, serviceName }) => ({ pid, type, serviceName })),
    views: BaseWindow.getAllWindows().flatMap((window) => window.contentView.children
      .map((view) => ({ id: view.webContents?.id, bounds: view.getBounds() }))),
    contents: webContents.getAllWebContents().map((contents) => ({
      id: contents.id, pid: contents.getOSProcessId(), url: contents.getURL(),
    })),
  }));
}

async function sample(app) {
  const owners = await inventory(app);
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-File', sampler, '-RootId', String(owners.pid),
    '-Samples', String(sampleCount), '-DelayMilliseconds', String(sampleIntervalMs)]);
  const samples = JSON.parse(stdout);
  assert.equal(samples.length, sampleCount);
  const groups = (pid) => {
    if (pid === owners.pid) return 'main';
    const contents = owners.contents.filter((entry) => entry.pid === pid);
    if (contents.some((entry) => entry.url === chromeUrl)) return 'shell';
    if (contents.length) return contents.length > 1 ? 'pagesShared' : 'page';
    const metric = owners.metrics.find((entry) => entry.pid === pid);
    if (metric?.type === 'GPU') return 'gpu';
    if (metric?.serviceName?.includes('NetworkService')) return 'network';
    return metric?.type === 'Utility' ? 'otherUtility' : 'unknown';
  };
  const attributed = samples.map(({ processes }) => {
    const totals = {};
    for (const process of processes) {
      const group = groups(process.pid);
      const counters = totals[group] ??= { privateResident: 0, privateCommit: 0, workingSet: 0 };
      for (const key of Object.keys(counters)) counters[key] += process[key];
    }
    return totals;
  });
  const summarize = (counter) => {
    const values = samples.map(({ processes }) => processes.reduce((sum, process) => sum + process[counter], 0) / 2 ** 20);
    return { median: median(values), min: Math.min(...values), max: Math.max(...values) };
  };
  return { owners, samples, attributed,
    summaryMiB: { privateResident: summarize('privateResident'), privateCommit: summarize('privateCommit'), workingSet: summarize('workingSet') } };
}

async function inspectTab(app, target, setup = false) {
  return app.evaluate(async ({ webContents }, { target, setup }) => {
    const contents = webContents.getAllWebContents().find((item) => item.getURL() === target);
    if (!contents || contents.isLoadingMainFrame()) return null;
    const page = await contents.executeJavaScript(`(() => {
      if (${setup}) window.fixtureMarker = 'retained';
      return { visible: document.visibilityState, width: innerWidth, height: innerHeight,
        title: document.querySelector('h1')?.textContent, marker: window.fixtureMarker ?? null };
    })()`);
    return { ...page, pid: contents.getOSProcessId(), id: contents.id };
  }, { target, setup });
}

async function backgroundMedia(app, target, start = false) {
  let audio;
  if (start) {
    // Ten seconds of PCM silence exercises the player without producing audible sound.
    const wav = Buffer.alloc(44 + 160_000);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8_000, 24);
    wav.writeUInt32LE(16_000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    audio = `data:audio/wav;base64,${wav.toString('base64')}`;
  }
  return app.evaluate(async ({ webContents }, { target, audio }) => {
    const contents = webContents.getAllWebContents().find((item) => item.getURL() === target);
    if (audio) await contents.executeJavaScript(`window.fixtureAudio = new Audio(${JSON.stringify(audio)}); window.fixtureAudio.play()`, true);
    return contents.executeJavaScript(`({ time: window.fixtureAudio.currentTime, paused: window.fixtureAudio.paused })`);
  }, { target, audio });
}

async function run(fixture, profile, scenario) {
  const measureIpc = scenario === 'populatedIpc';
  const visibilityProbe = scenario === 'visibilityProbe';
  const measureMemory = !measureIpc && !visibilityProbe;
  const app = await _electron.launch({ cwd: source, args: ['.'], chromiumSandbox: true,
    env: { ...process.env, SAPIFORTIS_TEST_PROFILE: profile }, timeout: 20_000 });
  const checks = {};
  const measure = {};
  try {
    const shell = await until(() => app.context().pages().find((page) => page.url() === chromeUrl), 'trusted shell');
    await shell.getByRole('heading', { name: 'Sapifortis', exact: true }).waitFor({ timeout: 15_000 });
    const start = await inventory(app);
    assert.ok(!Object.values(start.switches).some(Boolean));
    const action = async (data) => assert.ok((await invoke(shell, data)).ok, data.type);
    const targets = Array.from({ length: 10 }, (_, id) => `${fixture.origin}/tab/${id}`);
    const select = async (i) => {
      if (i === 0) await action({ type: 'navigate', input: targets[0] });
      else await action({ type: 'tabs:new', url: targets[i] });
      const ready = await until(async () => {
        const page = await inspectTab(app, targets[i]);
        return page?.visible === 'visible' && page.width > 0 && page.height > 0 && page.title ? page : null;
      }, `visible and rendered fixture page ${i}`);
      const selected = await shell.locator('.tab-select[aria-current="page"]').count();
      assert.ok(selected >= 1);
      return { ...ready, shellSelectedTabControls: selected };
    };

    if (measureIpc) {
      await shell.evaluate(() => {
        const payloads = [];
        const encoder = new TextEncoder();
        const stop = window.sapifortis.subscribe((state) => payloads.push({ time: performance.now(), panel: state.panel,
          bytes: encoder.encode(JSON.stringify(state)).length, history: state.history.length,
          bookmarks: state.bookmarks.length, downloads: state.downloads.length }));
        window.fixtureIpcSnapshot = () => { stop(); return payloads; };
      });
    }

    checks.one = await select(0);
    if (measureMemory) {
      await delay(settleMs);
      measure.one = await sample(app);
    }
    await inspectTab(app, targets[0], true);
    checks.tabs = [checks.one];
    for (let i = 1; i < targets.length; i++) checks.tabs.push(await select(i));
    checks.background = await inspectTab(app, targets[0]);
    assert.equal(checks.background.marker, 'retained');
    assert.equal(checks.background.id, checks.one.id);
    if (measureMemory) {
      await delay(settleMs);
      measure.ten = await sample(app);
    }

    const ids = await shell.evaluate(async () => (await window.sapifortis.getState()).tabs.map((entry) => entry.id));
    assert.equal(ids.length, 10);
    await action({ type: 'tabs:select', id: ids[0] });
    checks.reselected = await until(async () => {
      const page = await inspectTab(app, targets[0]);
      return page?.visible === 'visible' && page.width > 0 ? page : null;
    }, 'first fixture page to reappear');
    assert.equal(checks.reselected.marker, 'retained');
    assert.equal(checks.reselected.id, checks.one.id);

    if (visibilityProbe) {
      await action({ type: 'tabs:split', id: ids.at(-1) });
      checks.split = await until(async () => {
        const split = await Promise.all([inspectTab(app, targets[0]), inspectTab(app, targets.at(-1))]);
        return split.every((view) => view?.visible === 'visible' && view.width > 0 && view.height > 0) ? split : null;
      }, 'both split views to have visible content');
      await action({ type: 'tabs:unsplit' });
      await backgroundMedia(app, targets[0], true);
      const initialAudio = await until(async () => {
        const status = await backgroundMedia(app, targets[0]);
        return status.time > 0.1 ? status : null;
      }, 'foreground audio to advance');
      await action({ type: 'tabs:select', id: ids.at(-1) });
      await delay(1_250);
      checks.audio = await backgroundMedia(app, targets[0]);
      checks.audio.initialTime = initialAudio.time;
      checks.audio.advanced = !checks.audio.paused && checks.audio.time > initialAudio.time + 0.1;
      checks.audio.visibility = (await inspectTab(app, targets[0])).visible;
      await action({ type: 'tabs:select', id: ids[0] });
      const workspace = await shell.evaluate(async () => (await window.sapifortis.getState()).workspaceId);
      await action({ type: 'workspace:create', name: 'Isolated fixture workspace', isolated: true });
      checks.awayFromWorkspace = await inspectTab(app, targets[0]);
      await action({ type: 'workspace:select', id: workspace });
      checks.backToWorkspace = await until(async () => {
        const page = await inspectTab(app, targets[0]);
        return page?.visible === 'visible' && page.width > 0 ? page : null;
      }, 'the original workspace to display its retained page');
      assert.equal(checks.backToWorkspace.id, checks.one.id);
      assert.equal(checks.backToWorkspace.marker, 'retained');
    }

    for (const id of ids.slice(1)) await action({ type: 'tabs:close', id });
    await until(async () => (await inventory(app)).contents.length === 2, 'closed pages to release their WebContents');
    if (measureMemory) {
      await delay(settleMs);
      measure.postClose = await sample(app);
    }

    if (measureIpc) {
      measure.ipc = await shell.evaluate(() => window.fixtureIpcSnapshot());
      assert.ok(measure.ipc.length >= 10);
      await shell.getByRole('button', { name: 'Remove bookmark', exact: true }).waitFor();
      await action({ type: 'panel', panel: 'history' });
      await shell.getByRole('heading', { name: 'History', exact: true }).waitFor();
      await shell.getByText('Fixture history 0', { exact: false }).first().waitFor();
      await action({ type: 'panel', panel: 'bookmarks' });
      await shell.getByRole('heading', { name: 'Bookmarks', exact: true }).waitFor();
      await shell.getByText('Fixture bookmark 0', { exact: false }).first().waitFor();
      await action({ type: 'panel', panel: 'downloads' });
      await shell.getByRole('heading', { name: 'Download Center', exact: true }).waitFor();
      await shell.getByText('fixture-249.pdf', { exact: true }).waitFor();
      checks.panels = await shell.evaluate(async () => {
        const state = await window.sapifortis.getState();
        return { history: state.history.length, bookmarks: state.bookmarks.length, downloads: state.downloads.length };
      });
      assert.deepEqual(checks.panels, { history: 250, bookmarks: 1000, downloads: 250 });
      checks.displayRecovery = await shell.evaluate(async () => {
        const state = await window.sapifortis.getState('display');
        return { history: state.history.length, bookmarks: state.bookmarks.length, downloads: state.downloads.length };
      });
    }

    await action({ type: 'tabs:reopen' });
    checks.reopened = await until(async () => {
      const page = await inspectTab(app, targets.at(-1));
      return page?.visible === 'visible' ? page : null;
    }, 'last closed page to open again');
    assert.notEqual(checks.reopened.id, checks.tabs.at(-1).id);
    return { checks, measure };
  } finally {
    await app.close();
  }
}

const fixture = await fixtureServer();
const profiles = [];
try {
  const result = {
    at: new Date().toISOString(), settleMs, sampleCount, sampleIntervalMs, records,
    scope: 'Pinned Electron dev build, visible loopback fixture, Playwright inspector attached to both variants. JSON UTF-8 is a payload size proxy.',
    hashes: Object.fromEntries(await Promise.all(['dist/main/index.cjs', 'dist/preload/index.cjs', 'dist/shell/renderer.html', 'native/sapifortis-core.node']
      .map(async (file) => [file, await sha256(file)]))),
    runs: {},
  };
  for (const name of requested.length ? requested : scenarios) {
    const profile = await disposableDirectory('benchmark');
    profiles.push(profile);
    if (name.startsWith('populated')) seedProfile(profile, fixture.origin);
    result.runs[name] = await run(fixture, profile, name);
    if (result.runs[name].measure.one) console.log(name, result.runs[name].measure.one.summaryMiB.privateResident.median);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
  }
} finally {
  await fixture.close();
  await Promise.all(profiles.map(removeDisposable));
}
