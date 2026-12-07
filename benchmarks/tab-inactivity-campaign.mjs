import { appendFile, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  assert, closeBrowser, connection, delay, evaluate, hostState, identity, invoke, latency, localLauncher, mainMix,
  nativeWindow, now, pageInputCheck, pageReady, pages, poll, ps, runBrowser,
  samePage, selectTab, setupWorkload, sha256, shell, shellUrl, withTarget,
} from './paired-browser-comparison.mjs';

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const output = here('../evidence/tab-inactivity/campaign/');
const assets = here('../evidence/tab-inactivity-20261206/feature-media/');
const campaign = 'sapifortis-tab-inactivity-20261206';
const viewport = { width: 1280, height: 680 };
const sampleTimesMs = [120000, 122000, 124000, 126000, 128000, 130000, 132000];
const assignmentPositions = [1, 2];
const modes = [
  ['epic-light', 'Epic Light', 5000, 0, 0, [247.4, 277.4], [35.0, 39.2]],
  ['ultra-light', 'Ultra Light', 10000, 0, 0, [337.4, 374.9], [47.7, 53.0]],
  ['light', 'Light', 15000, 0, 0, [449.9, 487.4], [63.6, 68.9]],
  ['balanced', 'Balanced', 30000, 0, 0, [637.3, 667.3], [90.1, 94.4]],
  ['fast', 'Heavy', 60000, 0, 0, [787.3, 862.2], [111.3, 122.0]],
  ['ultra-fast', 'Ultra Heavy', 90000, 2, 2, [1049.7, 1124.7], [148.5, 159.1]],
];
const slots = [
  { slot: 1, browser: 'brave', mode: null, name: 'Brave' },
  ...modes.map(([mode, name, timeoutMs, capacity, used, absoluteMiB, index], i) => ({
    slot: i + 2, browser: 'sapifortis', mode, name, timeoutMs, capacity, used, absoluteMiB, index,
  })),
];
const recordName = (slot) => 'slot-' + String(slot).padStart(2, '0') + '.json';
const sampleName = (slot) => 'slot-' + String(slot).padStart(2, '0') + '-windows.jsonl';
const targetText = (error) => String(error?.message ?? error)
  .replace(/https?:\/\/[^\s"'<>]+/g, (address) => address.replace(/[?#].*$/, ''));
const event = (type, data) => console.log(type, JSON.stringify(data));
const format = (value) => JSON.stringify(value, null, 2) + '\n';
const useFile = (name) => path.join(output, name);
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const processIds = (process) => process.pid + '/' + process.creationUtc;
const elapsed = (startedAt) => Number((performance.now() - startedAt).toFixed(3));

async function readIfPresent(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function save(record) {
  const file = useFile(recordName(record.slot));
  const next = file + '.' + randomUUID() + '.next';
  await writeFile(next, format(record), { flush: true });
  await rename(next, file);
}

async function ledger(entry) {
  await appendFile(useFile('launch-ledger.jsonl'), JSON.stringify({ campaign, at: now(), ...entry }) + '\n', { flush: true });
}

async function inspectHost() {
  const [desktop, host] = await Promise.all([
    ps('-File', [here('./tab-inactivity-host.ps1'), '-RunnerPid', String(process.pid)]).then(({ stdout }) => JSON.parse(stdout)),
    hostState(),
  ]);
  return { ...host, ...desktop };
}

function hostGate(host, baseline = host) {
  assert(host.session === host.activeConsole && host.inputDesktopAvailable && host.visibleForegroundWindow,
    'An unlocked interactive Windows console and visible foreground window are required.');
  assert(host.countersAvailable, 'Win32_PerfRawData_PerfProc_Process did not return resident and commit counters for the runner.');
  assert(host.otherBrowsers.length === 0, 'Another desktop browser is active. Process names: ' +
    [...new Set(host.otherBrowsers.map((entry) => entry.ProcessName))].join(', '));
  assert(host.systemDpi > 0 && host.display.some((entry) =>
    entry.CurrentHorizontalResolution >= (viewport.width + 40) * host.systemDpi / 96 &&
    entry.CurrentVerticalResolution >= (viewport.height + 170) * host.systemDpi / 96),
  'The visible Windows display cannot fit the common 1280 by 680 CSS-pixel content viewport.');
  for (const key of ['display', 'power', 'systemDpi', 'ac', 'batterySaver', 'session']) {
    assert(JSON.stringify(host[key]) === JSON.stringify(baseline[key]), 'The frozen Windows host property changed: ' + key);
  }
}

async function buildIdentity(executable, browser) {
  const build = await identity(executable, browser);
  if (browser === 'brave') {
    const directory = path.dirname(build.executable);
    const version = build.fileVersionInfo.ProductVersion;
    const versions = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^\d+(?:\.\d+){3}$/.test(entry.name))
      .map((entry) => entry.name);
    const candidates = versions.filter((entry) => entry === version || entry.split('.').slice(1).join('.') === version);
    const actual = candidates.length === 1 ? candidates[0] : versions.length === 1 ? versions[0] : null;
    assert(actual, 'The installed Brave engine directory is ambiguous.');
    const files = await readdir(path.join(directory, actual));
    const engine = ['brave.dll', 'chrome.dll'].find((name) => files.includes(name));
    assert(engine, 'The installed Brave engine DLL was not found in ' + actual);
    build.engine = { directory: actual, file: engine, sha256: await sha256(path.join(directory, actual, engine)) };
    if (await readIfPresent(path.join(directory, 'initial_preferences'))) {
      build.hashes.initialPreferences = await sha256(path.join(directory, 'initial_preferences'));
    }
  }
  return build;
}

const snapshot = (session) => shell(session, `window.sapifortis.getState().then(state => ({
  active: state.activeTabId, split: state.splitTabId, panel: state.panel, build: state.version,
  mode: state.settings.memoryMode, keepActive: state.keepActive,
  capacities: {heavy: state.settings.heavyKeepActive, ultraHeavy: state.settings.ultraHeavyKeepActive},
  language: state.settings.language, privacy: state.privacy.enabled, extensions: state.extensions.length,
  pressure: state.memory?.pressure ?? null, inactivityAvailable: state.inactivityAvailable,
  mediaPriority: state.mediaPriority, tabs: state.tabs.map(({id, url, error, loading, zoom,
    lifecycle, protections, keepActive, eligibleIdleMs}) =>
    ({id, url, error, loading, zoom, lifecycle, protections, keepActive, eligibleIdleMs}))
}))`);

async function applyMode(session, mode) {
  await invoke(session, { type: 'panel', panel: 'settings' });
  await poll(() => shell(session, 'Boolean(document.querySelector("#performance-heading"))'),
    Boolean, 'The normal Performance settings panel was not available');
  if (mode !== 'balanced') {
    const chosen = await shell(session, `(() => {
      const select = document.querySelector('#performance-heading').parentElement.querySelector('select');
      const value = ${JSON.stringify(mode)};
      if (![...select.options].some((option) => option.value === value)) return false;
      select.value = value;
      select.dispatchEvent(new Event('change', {bubbles: true}));
      return true;
    })()`);
    assert(chosen, 'The requested option was not present in the normal Performance setting.');
  }
  await poll(() => snapshot(session), (state) => state.mode === mode,
    'The requested mode was not read back from normal settings');
  session.record.performanceControl = await shell(session, `(() => {
    const settings = document.querySelector('#performance-heading').parentElement;
    return { selected: settings.querySelector('select').selectedOptions[0].textContent,
      timeoutLabel: Array.from(settings.querySelectorAll(':scope > p'), (p) => p.textContent)
        .find((label) => label.startsWith('Background inactivity timeout')),
      capacityControl: settings.querySelectorAll('select')[1]?.value ?? null,
      settingsUnavailableMessage: Array.from(settings.querySelectorAll(':scope > p'), (p) => p.textContent)
        .find((label) => label.includes('unavailable in this build')) ?? null };
  })()`);
  assert(session.record.performanceControl.timeoutLabel?.endsWith(session.record.timeoutMs / 1000 + ' seconds'),
    'The localized settings timeout did not match the frozen mode duration.');
  await invoke(session, { type: 'panel', panel: 'browse' });
}

async function configureAssignment(session, tab, position, expectedUsed) {
  const state = await snapshot(session);
  const index = state.tabs.findIndex(({ id }) => id === tab.appId);
  assert(index >= 0 && state.active !== tab.appId, 'A designated keep-active tab was absent or still selected.');
  const opened = await shell(session, `(() => {
    const button = document.querySelectorAll('.tab-select')[${index}];
    if (!button) return false;
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    return true;
  })()`);
  assert(opened, 'The designated tab did not have a chrome control.');
  const clicked = await poll(() => shell(session, `(() => {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (button) => button.textContent.trim() === 'Keep active indefinitely' && !button.disabled);
    if (!item) return false;
    item.click();
    return true;
  })()`), Boolean, 'The normal keep-active product control was not available');
  assert(clicked, 'The designated keep-active item was unavailable.');
  const after = await poll(() => snapshot(session), (current) =>
    current.keepActive.used === expectedUsed && current.tabs.some((entry) =>
      entry.id === tab.appId && entry.keepActive === 'effective') && current.active === state.active,
  'The designated keep-active assignment was not read back or changed the active tab');
  session.record.assignmentActions ??= [];
  session.record.assignmentActions.push({
    position, appId: tab.appId, url: tab.site[1], at: now(), method: 'Tab menu (Shift+F10), Keep active indefinitely',
    capacity: after.keepActive.capacity, used: after.keepActive.used, selectedTabId: after.active,
  });
}

function checkViewport(observation, dpi, site) {
  assert(Math.abs(observation.width - viewport.width) <= 2 && Math.abs(observation.height - viewport.height) <= 2 &&
    observation.dpr === dpi / 96, site + ' did not match the frozen viewport and device pixel ratio.');
}

async function checkpoint(session, expected, checkAssignments = true) {
  const observedAt = now();
  const targets = (await pages(session)).filter((target) => target.url !== shellUrl);
  if (session.browser === 'brave') {
    const tabs = expected.map((tab) => ({
      url: tab.site[1], targetId: tab.targetId, observed: targets.some((target) =>
        target.id === tab.targetId && samePage(target.url, tab.site[1])), state: 'unknown',
    }));
    assert(targets.length === expected.length && tabs.every((tab) => tab.observed),
      'The Brave target count or ten-page identity changed.');
    return { observedAt, logicalCount: null, observedTargetCount: targets.length, tabs,
      pressure: null, observationLimit: 'Target listing and native foreground title. Per-tab lifecycle unavailable without activation.' };
  }
  const state = await snapshot(session);
  const record = session.record;
  assert(state.tabs.length === expected.length && expected.every((tab, i) =>
    state.tabs[i].id === tab.appId && samePage(state.tabs[i].url, tab.site[1]) && state.tabs[i].zoom === 1),
  'The Sapifortis logical tab order, identity, URL or default page zoom changed.');
  assert(state.active === expected.at(-1).appId && !state.split && state.panel === 'browse' &&
    state.tabs.at(-1).lifecycle === 'visible' && !state.tabs.at(-1).error && !state.tabs.at(-1).loading,
  'The final Sapifortis website was not the sole visible usable pane.');
  assert(targets.every((target) => expected.some((tab) => samePage(target.url, tab.site[1]))),
    'An unexpected website debugging target was present.');
  assert(state.mode === record.mode && state.keepActive.capacity === record.capacity &&
    state.capacities.heavy === 0 && state.capacities.ultraHeavy === 2 && state.extensions === 0,
  'Effective mode, default quota or clean extension state differed from the frozen slot.');
  if (checkAssignments) {
    const used = state.tabs.flatMap((tab, index) => tab.keepActive === 'effective' ? [index + 1] : []);
    const planned = record.used ? assignmentPositions : [];
    assert(state.keepActive.used === record.used && JSON.stringify(used) === JSON.stringify(planned),
      'The frozen keep-active positions and effective usage did not match.');
  }
  return {
    observedAt, logicalCount: state.tabs.length, observedTargetCount: targets.length,
    tabs: state.tabs.map((tab) => ({ ...tab, appId: tab.id, state: tab.lifecycle,
      visiblePane: tab.id === state.active ? 'primary' : null,
      targetIds: targets.filter((target) => samePage(target.url, tab.url)).map(({ id }) => id) })),
    active: state.active, panel: state.panel, mode: state.mode, effectiveTimeoutMs: record.timeoutMs,
    keepActive: state.keepActive, pressure: state.pressure, mediaPriority: state.mediaPriority,
    inactivityAvailable: state.inactivityAvailable,
  };
}

function classifyProcess(process, root) {
  if (process.pid === root) return 'browser main';
  if (process.type === 'renderer') return 'renderer (shell, page, extension or shared attribution unresolved)';
  if (process.type === 'gpu-process') return 'GPU';
  if (process.utility === 'network.mojom.NetworkService') return 'network service';
  if (process.type === 'crashpad-handler' || /crashpad/i.test(process.imageName)) return 'crashpad';
  if (process.type === 'utility') return 'other utility';
  return 'other or unknown helper';
}

async function readJournal(session) {
  const raw = await readIfPresent(useFile(sampleName(session.record.slot)));
  return (raw ?? '').replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse)
    .map((sample) => ({ ...sample, processes: sample.processes.map((row) => ({
      ...row, classification: classifyProcess(row, session.child.pid),
    })) }));
}

async function collectSamples(session, window, finalTab) {
  const record = session.record;
  const headline = record.headline;
  const file = useFile(sampleName(record.slot));
  await writeFile(file, '', { flag: 'wx' });
  try {
    await ps('-File', [here('./browser-process-sample.ps1'), '-RootId', String(session.child.pid),
      '-Samples', '7', '-DelayMilliseconds', '2000', '-WatchForeground', '-StrictForeground',
      '-TargetStartUtc', headline.targetStartUtc, '-RootCreationUtc', record.launch.creationUtc,
      '-ExpectedExecutable', session.executable, '-OwnedDirectory', session.temp, '-Port', String(session.port),
      '-SampleJournal', file, '-ExpectedWindowDpi', String(window.dpi),
      '-ExpectedOuterWidth', String(window.outerWidth), '-ExpectedOuterHeight', String(window.outerHeight),
      ...(session.browser === 'brave' ? ['-ExpectedTitlePrefix', finalTab.title] : []),
    ], 166_000);
  } finally {
    headline.samples = await readJournal(session);
    await save(record);
  }
  const { samples } = headline;
  assert(samples.length === sampleTimesMs.length, 'Windows did not return all seven foreground counter samples.');
  const root = session.child.pid;
  for (const [index, sample] of samples.entries()) {
    const rows = sample.processes;
    const ids = rows.map((process) => process.pid);
    assert(sample.foregroundAtStart && sample.foregroundAtEnd && sample.foregroundRecoveries === 0,
      'The owned foreground or native window conditions changed in sample ' + (index + 1));
    assert(rows.some((row) => row.pid === root && row.creationUtc === record.launch.creationUtc) &&
      !sample.missingPids.length && new Set(ids).size === ids.length &&
      new Set(rows.map(processIds)).size === ids.length && sample.discoveredPids.length === ids.length &&
      ids.every((pid) => sample.discoveredPids.includes(pid)),
    'The Windows counters failed whole-tree collection or ownership in sample ' + (index + 1));
    assert(rows.every((row) => ['privateResident', 'privateCommit', 'workingSet']
      .every((key) => Number.isSafeInteger(row[key]) && row[key] >= 0)),
    'A Windows memory counter was missing or was not a nonnegative integer in sample ' + (index + 1));
    const fromTarget = Date.parse(sample.startUtc) - Date.parse(headline.targetStartUtc);
    const cadence = index ? sample.startElapsedMs - samples[index - 1].startElapsedMs : 0;
    assert(index ? Math.abs(cadence - 2000) <= 600 : Math.abs(fromTarget) <= 500,
      'The Windows counter timestamp was outside the frozen start or cadence tolerance at sample ' + (index + 1));
  }
  headline.bytes = Object.fromEntries(['privateResident', 'privateCommit', 'workingSet'].map((name) => {
    const values = samples.map(({ processes }) => processes.reduce((sum, row) => sum + row[name], 0));
    const sorted = values.toSorted((a, b) => a - b);
    return [name, { samples: values, min: sorted[0], median: sorted[3], max: sorted[6] }];
  }));
  headline.privateWorkingSetMiB = headline.bytes.privateResident.median / 1048576;
}

async function reopenCheck(session, tabs, protocol) {
  const record = session.record;
  record.reopening = [];
  for (const tab of tabs) {
    const started = performance.now();
    let result;
    try {
      const before = (await snapshot(session)).tabs.find(({ id }) => id === tab.appId);
      assert(before, 'The logical tab was absent before explicit selection.');
      await selectTab(session, tab);
      const observation = await pageReady(session, tab.site);
      checkViewport(observation, protocol.host.systemDpi, tab.site[0]);
      const after = await snapshot(session);
      assert(after.active === tab.appId && after.tabs.some(({ id, lifecycle }) =>
        id === tab.appId && lifecycle === 'visible'), 'The requested logical tab was not the usable visible pane.');
      result = { site: tab.site[0], appId: tab.appId, before: before.lifecycle, after: 'visible',
        priorTargetId: tab.targetId, ...observation, usableMs: elapsed(started),
        reloaded: observation.targetId !== tab.targetId || observation.timeOrigin !== tab.timeOrigin };
      const inputAt = performance.now();
      result.input = await pageInputCheck(session, { ...tab, ...observation });
      result.inputMs = elapsed(inputAt);
      const final = (await pages(session)).find(({ id }) => id === observation.targetId);
      assert(final && samePage(final.url, tab.site[1]), 'The post-input site identity changed.');
    } catch (error) { result = { site: tab.site[0], appId: tab.appId, ...result, error: targetText(error) }; }
    record.reopening.push(result);
    await save(record);
    event('USAGE', { slot: record.slot, site: result.site, reloaded: result.reloaded,
      usableMs: result.usableMs, error: result.error });
  }
  const ready = record.reopening.filter((entry) => !entry.error);
  record.latencyMs = {
    switchToReady: latency(ready.filter((entry) => !entry.reloaded).map((entry) => entry.usableMs)),
    reopenToReady: latency(ready.filter((entry) => entry.reloaded).map((entry) => entry.usableMs)),
    interaction: latency(ready.map((entry) => entry.inputMs)),
  };
  assert(ready.length === tabs.length, 'One or more Sapifortis post-sample tabs did not pass explicit use validation.');
}

async function readBraveSettings(session) {
  const settings = {
    source: 'Clean disposable profile, shipped Shields and hardware defaults left in place.',
    memorySaver: null, shields: null, hardwareAcceleration: null,
    scope: 'Selected persisted settings when present. An absent preference does not establish the effective value.',
  };
  // Chromium can defer writing a fresh Preferences file. Read only named scalar preferences.
  try {
    const prefs = await readJson(path.join(session.temp, 'profile', 'Default', 'Preferences'));
    settings.memorySaver = prefs.performance_tuning?.high_efficiency_mode?.state ?? null;
    settings.hardwareAcceleration = prefs.hardware_acceleration_mode?.enabled ?? null;
  } catch (error) { settings.preferenceReadError = error.code ?? error.name; }
  return settings;
}

async function gpuInfo(session) {
  const info = await session.root.send('SystemInfo.getInfo');
  const gpu = info.gpu;
  return {
    devices: gpu.devices,
    featureStatus: gpu.featureStatus,
    videoDecoding: gpu.videoDecoding,
    renderer: gpu.auxAttributes?.glRenderer ?? null,
    vendor: gpu.auxAttributes?.glVendor ?? null,
    sandboxed: gpu.auxAttributes?.sandboxed ?? null,
  };
}

function localPage(session, target) {
  const evaluatePage = (fn, value) => evaluate(session, target,
    typeof fn === 'function' ? '(' + fn + ')(' + (JSON.stringify(value) ?? 'undefined') + ')' : fn);
  const click = async (selector) => {
    const point = await evaluatePage((query) => {
      const element = document.querySelector(query);
      if (!element) return null;
      element.scrollIntoView({ block: 'center' });
      const box = element.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, selector);
    assert(point, 'The local feature control was absent: ' + selector);
    await withTarget(session, target, async (client) => {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await client.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      }
    });
  };
  return {
    evaluate: evaluatePage, click, locator: (selector) => ({ click: () => click(selector) }),
    context: () => ({ newCDPSession: async () => {
      const client = connection(target.webSocketDebuggerUrl, session.port);
      return { send: client.send, on: client.on, detach: () => client.close() };
    } }),
    waitForFunction: (fn, value, options = {}) =>
      poll(() => evaluatePage(fn, value), Boolean, 'The local feature condition timed out', options.timeout ?? 30_000),
  };
}

async function heavyProbes(session, feature) {
  const mode = session.record.mode;
  if (!feature?.server) return { status: 'unverified', reason: feature?.reason ?? 'Feature probe inputs unavailable.' };
  const { urls } = feature.server;
  const navigate = async (url) => {
    assert([urls.game + '?api=webgl', urls.game + '?api=webgpu', urls.video[mode]].includes(url),
      'A post-sample probe requested an unfrozen page.');
    await invoke(session, { type: 'tabs:new', url });
    const target = await poll(async () => {
      const candidate = (await pages(session)).find((entry) => entry.url === url);
      if (!candidate) return null;
      const state = await evaluate(session, candidate, '({ ready: document.readyState, visible: document.visibilityState })');
      return state.ready === 'complete' && state.visible === 'visible' ? candidate : null;
    }, Boolean, 'The local feature page was not usable');
    return localPage(session, target);
  };
  return feature.run({
    mode, urls, navigate, gpuInfo: () => gpuInfo(session),
    foreground: async () => (await nativeWindow(session)).foreground,
  });
}

async function prepareFeatureProbes() {
  try {
    const featureFiles = ['tab-inactivity-feature-probes.mjs', 'tab-inactivity-feature-media.mjs',
      'tab-inactivity-game-fixture.js', 'tab-inactivity-video-fixture.js'];
    const features = await import('./tab-inactivity-feature-probes.mjs');
    const hashes = Object.fromEntries(await Promise.all(featureFiles.map(async (file) =>
      [file, await sha256(here('./' + file))])));
    hashes['media-manifest.json'] = await sha256(path.join(assets, 'media-manifest.json'));
    const server = await features.startFeatureProbeServer(assets);
    return {
      server, run: features.runHeavyFeatureProbes,
      manifest: { protocol: features.featureProbeProtocol, hashes, media: server.mediaManifest,
        orderedPaths: ['/game?api=webgl', '/game?api=webgpu', '/video/<mode>'] },
    };
  } catch (error) { return { manifest: { unavailable: targetText(error) }, reason: targetText(error) }; }
}

function tcpProbe(url) {
  const host = new URL(url).hostname;
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = createConnection({ host, port: 443, autoSelectFamily: true });
    const finish = (reachable, error = null) => {
      socket.destroy();
      resolve({ host, port: 443, reachable, elapsedMs: elapsed(started), error });
    };
    socket.setTimeout(5000, () => finish(false, 'timeout'));
    socket.once('connect', () => finish(true));
    socket.once('error', (error) => finish(false, error.code ?? error.name));
  });
}

async function identifyBuilds(values) {
  const results = await Promise.allSettled([
    buildIdentity(values['sapifortis-exe'], 'sapifortis'),
    buildIdentity(values['brave-exe'], 'brave'),
  ]);
  return Object.fromEntries(['sapifortis', 'brave'].map((name, index) => {
    const result = results[index];
    return [name, result.status === 'fulfilled' ? result.value : { unavailable: targetText(result.reason) }];
  }));
}

async function makeManifest(values, feature, launcher) {
  const [builds, host, reachability, tools, loopback] = await Promise.all([
    identifyBuilds(values), inspectHost(), Promise.all(mainMix.map((site) => tcpProbe(site[1]))),
    Promise.all(['tab-inactivity-campaign.mjs', 'paired-browser-comparison.mjs', 'windows-browser-window.ps1',
      'browser-process-sample.ps1', 'tab-inactivity-host.ps1'].map(async (file) => [file, await sha256(here('./' + file))])),
    fetch(launcher, { signal: AbortSignal.timeout(3000) }).then((response) => response.ok),
  ]);
  assert(loopback, 'The loopback-only setup launcher was not reachable.');
  let hostBlock = null;
  try { hostGate(host); }
  catch (error) { hostBlock = targetText(error); }
  const temporary = path.join(os.tmpdir(), 'sap-campaign-write-probe-' + process.pid);
  await writeFile(temporary, 'write probe', { flag: 'wx' });
  await unlink(temporary);
  return {
    schema: 1, campaign, frozenAt: now(), protocol: 'seven-slot same-foreground-120',
    runtime: { node: process.version, platform: process.platform, arch: process.arch, os: os.release(),
      cpu: os.cpus()[0].model, logicalCpu: os.availableParallelism(), physicalMemoryBytes: os.totalmem() },
    builds, host, hostBlock, reachability, tools: Object.fromEntries(tools),
    launchPolicy: {
      maximum: 7, launchesPerSlot: 1, restartPolicy: 'Only a slot without a durable launch reservation may start after verifying frozen assets.',
      brave: 'Clean --user-data-dir; normal flags, shipped preferences; no sign-in; no first-run/default-browser interference.',
      sapifortis: 'Packaged --temporary-profile; normal browser settings and tab menu. No custom memory flags.',
      diagnostics: 'Loopback CDP for browser targets and trusted read-only shell. No website JavaScript evaluations inside the headline interval.',
    },
    settings: {
      defaultMode: 'balanced', profileAssignments: { heavy: 0, ultraHeavy: 2 }, pageZoom: 1,
      assignmentPositions, assignmentRule: 'The first two background positions in the fixed ten-site order, assigned after opening position three.',
    },
    measurement: {
      viewport, dpi: host.systemDpi, devicePixelRatio: host.systemDpi / 96, viewportToleranceCssPx: 2, sampleTimesMs,
      sampleStartToleranceMs: 500, betweenSampleCadenceToleranceMs: 600,
      foreground: 'Expected native window, size and DPI, no recovery. Brave requires its final title as the window caption prefix.',
      processKeys: 'PID and process creation UTC; full Windows tree, matched crashpad, and browser-level process inventory reconciliation.',
      metrics: ['Win32 WorkingSetPrivate (primary)', 'Win32 PrivateBytes', 'Win32 WorkingSet'],
      rounding: 'Check both bands inclusively after rounding each stored estimate to the nearest tenth, ties away from zero.',
    },
    sites: mainMix.map(([name, url, contentMarker], i) => ({ position: i + 1, name, url, contentMarker })),
    navigation: 'Visit and validate in order. Accept the same HTTPS origin and path ignoring a single final slash, query and fragment. Each page must paint, finish loading, show expected content and be interactive. Close local setup launcher after the first visit. Hold the final page selected throughout the headline.',
    plan: slots.map((slot) => ({ ...slot, recordPath: recordName(slot.slot), samplesPath: sampleName(slot.slot) })),
    ledgerPath: 'launch-ledger.jsonl', feature: feature.manifest,
  };
}

async function verifyIdentity(values, manifest, feature) {
  const builds = await identifyBuilds(values);
  assert(JSON.stringify(builds) === JSON.stringify(manifest.builds), 'The frozen browser identities no longer match the executables.');
  for (const [file, hash] of Object.entries(manifest.tools)) {
    assert(await sha256(here('./' + file)) === hash, 'The frozen benchmark tool changed: ' + file);
  }
  assert(JSON.stringify(feature.manifest) === JSON.stringify(manifest.feature), 'The frozen post-sample feature inputs changed.');
}

async function runSlot(record, manifest, manifestSha256, launcher, feature) {
  const session = { browser: record.browser, record };
  let stage = 'preflight';
  try {
    const build = manifest.builds[record.browser];
    assert(!build.unavailable, build.unavailable);
    const host = await inspectHost();
    hostGate(host, manifest.host);
    record.hostBefore = { ...host, freePhysicalMemoryBytes: os.freemem() };
    assert(JSON.stringify(build) === JSON.stringify(await buildIdentity(build.executable, record.browser)),
      'The measured browser executable or engine changed after the manifest was frozen.');
    stage = 'launch';
    await runBrowser(session, build, launcher, [], async (args) => {
      record.startedAt = now();
      record.status = 'started';
      record.consumed = true;
      record.launch = { requestedAt: record.startedAt, arguments: args, rootPid: null };
      await ledger({ event: 'launch-reserved', slot: record.slot, browser: record.browser, mode: record.mode,
        manifestSha256, executableSha256: build.hashes.executable });
      await save(record);
    });
    stage = 'setup';
    const { stdout } = await ps('-Command', [
      '(Get-CimInstance Win32_Process -Filter "ProcessId = ' + session.child.pid +
      '" -Property CreationDate).CreationDate.ToUniversalTime().ToString("o")',
    ]);
    record.launch.creationUtc = stdout.trim();
    assert(record.launch.creationUtc.endsWith('Z'), 'The dedicated root process creation timestamp was not recorded.');
    await ledger({ event: 'spawned', slot: record.slot, rootPid: session.child.pid, rootCreationUtc: record.launch.creationUtc });
    await save(record);
    event('OPEN', { slot: record.slot, name: record.name, build: record.runtime.product, pid: session.child.pid });
    const tabs = await setupWorkload(session, mainMix, launcher, viewport, record.mode, {
      applyMode: (mode) => applyMode(session, mode),
      onVisit: async (tab, position) => {
        checkViewport(tab, host.systemDpi, tab.site[0]);
        if (record.used && position === 3) {
          for (const [i, assignment] of assignmentPositions.entries()) {
            await configureAssignment(session, record.initialTabs[assignment - 1], assignment, i + 1);
          }
        }
        await save(record);
      },
    });
    if (record.browser === 'brave') record.runtimeSettings = await readBraveSettings(session);
    else {
      const { tabs: _tabs, ...settings } = await snapshot(session);
      record.runtimeSettings = settings;
    }
    record.tabStates = { preSettle: await checkpoint(session, tabs) };
    const last = tabs.at(-1);
    const final = await pageReady(session, last.site, last.targetId);
    checkViewport(final, host.systemDpi, last.site[0]);
    const window = await nativeWindow(session);
    assert(window.foreground && !window.minimized && window.dpi === host.systemDpi,
      'The final native pane was not visibly foreground at the frozen DPI.');
    const startedMs = performance.now();
    const settledAt = now();
    const targetStartUtc = new Date(Date.parse(settledAt) + sampleTimesMs[0]).toISOString();
    record.headline = { settledAt, targetStartUtc, expectedSampleOffsetsMs: sampleTimesMs, samples: [],
      window, finalTargetId: last.targetId, finalExpectedUrl: last.site[1] };
    await save(record);
    stage = 'sampling';
    event('SETTLING', { slot: record.slot, targetStartUtc, finalPage: last.site[0] });
    const cancelling = new AbortController();
    const atStart = delay(Math.max(0, startedMs + sampleTimesMs[0] - 350 - performance.now()), undefined,
      { signal: cancelling.signal }).then(async () => {
      record.tabStates.sampleStart = await checkpoint(session, tabs);
      await save(record);
    });
    const sample = collectSamples(session, window, final);
    void sample.catch(() => cancelling.abort());
    const [collected, start] = await Promise.allSettled([sample, atStart]);
    if (collected.status === 'rejected') throw collected.reason;
    if (start.status === 'rejected') throw start.reason;
    record.tabStates.sampleEnd = await checkpoint(session, tabs);
    const inventory = (await session.root.send('SystemInfo.getProcessInfo')).processInfo;
    record.headline.browserInventoryAtEnd = inventory.map(({ id, type }) => ({ pid: id, type }));
    const known = new Set(record.headline.samples.flatMap(({ processes }) => processes.map(({ pid }) => pid)));
    assert(inventory.every(({ id, type }) => known.has(id) || type === 'renderer'),
      'A browser-identified stable helper was missing from the Windows census.');
    record.hostFreePhysicalMemoryBytesAfterHeadline = os.freemem();
    checkViewport(await pageReady(session, last.site, last.targetId), host.systemDpi, last.site[0]);
    record.afterSampleWindow = await nativeWindow(session);
    assert(record.afterSampleWindow.foreground && record.afterSampleWindow.dpi === window.dpi &&
      record.afterSampleWindow.outerWidth === window.outerWidth && record.afterSampleWindow.outerHeight === window.outerHeight,
    'The native window did not stay visible and at the frozen size at the sample end.');
    record.headline.sampleIntegrity = 'passed';
    await save(record);
    if (record.browser === 'sapifortis') {
      stage = 'reopening';
      try {
        await reopenCheck(session, tabs, manifest);
        record.usability = 'passed';
      } catch (error) {
        record.usability = 'failed';
        record.usabilityReason = targetText(error);
      }
    }
    record.status = record.usability === 'failed' ? 'invalid' : 'valid';
    record.valid = record.status === 'valid';
    if (!record.valid) record.excludedReason = record.usabilityReason;
    await save(record);
    if (['fast', 'ultra-fast'].includes(record.mode)) {
      try { record.probes = await heavyProbes(session, feature); }
      catch (error) { record.probes = { status: 'unverified', reason: targetText(error) }; }
    }
    event('RESULT', { slot: record.slot, status: record.status, samples: record.headline.samples.length,
      privateWorkingSetMiB: record.headline.privateWorkingSetMiB });
  } catch (error) {
    record.status = record.consumed ? stage === 'launch' ? 'failed' : 'invalid' : 'blocked';
    record.valid = false;
    record.excludedReason = targetText(error);
    record.failureStage = stage;
    event('EXCLUDED', { slot: record.slot, status: record.status, stage, reason: record.excludedReason });
  } finally {
    if (['fast', 'ultra-fast'].includes(record.mode) && !record.probes) {
      record.probes = { status: 'unverified', reason: 'This attempt did not reach the post-headline feature stage.' };
    }
    try { await closeBrowser(session); }
    catch (error) {
      record.cleanupError = targetText(error);
      event('CLEANUP_ERROR', { slot: record.slot, reason: record.cleanupError });
    }
    record.finishedAt = now();
    await save(record);
    await ledger({ event: 'finished', slot: record.slot, status: record.status, consumed: record.consumed });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    'sapifortis-exe': { type: 'string', default: 'release/tab-inactivity-20261206-r2/win-unpacked/Sapifortis.exe' },
    'brave-exe': { type: 'string', default: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' },
    preflight: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node benchmarks/tab-inactivity-campaign.mjs [--sapifortis-exe <candidate>] [--brave-exe <installed Brave>] [--preflight]');
    return;
  }
  assert(process.platform === 'win32' && process.arch === 'x64', 'This campaign requires Windows x64.');
  const local = await localLauncher();
  const launcher = 'http://127.0.0.1:' + local.address().port + '/control';
  const feature = await prepareFeatureProbes();
  let lock;
  try {
    if (values.preflight) {
      const preliminary = await makeManifest(values, feature, launcher);
      event('PREFLIGHT', preliminary);
      return;
    }
    await mkdir(output, { recursive: true });
    lock = await open(useFile('campaign.lock'), 'wx');
    await lock.writeFile(format({ pid: process.pid, start: now() }));
    await lock.sync();
    const previous = await readIfPresent(useFile('manifest.json'));
    const manifest = previous ? JSON.parse(previous) : await makeManifest(values, feature, launcher);
    if (previous) await verifyIdentity(values, manifest, feature);
    else await writeFile(useFile('manifest.json'), format(manifest), { flag: 'wx', flush: true });
    const manifestSha256 = createHash('sha256').update(previous ?? format(manifest)).digest('hex');
    const prior = await readIfPresent(useFile('launch-ledger.jsonl'));
    const history = prior?.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) ?? [];
    const consumed = history.filter((entry) => entry.event === 'launch-reserved').map((entry) => entry.slot);
    assert(consumed.length <= slots.length && new Set(consumed).size === consumed.length &&
      consumed.every((slot, index) => slots.some((entry) => entry.slot === slot) && (!index || slot > consumed[index - 1])),
    'The frozen campaign ledger cannot establish the launch limit or order.');
    const records = [];
    for (const plan of manifest.plan) {
      const existing = await readIfPresent(useFile(recordName(plan.slot)));
      const record = existing ? JSON.parse(existing) : {
        campaign, manifestSha256, ...plan, build: manifest.builds[plan.browser],
        consumed: false, status: 'unstarted', valid: false, startedAt: null, finishedAt: null,
      };
      assert(record.manifestSha256 === manifestSha256, 'Slot record belongs to a different frozen manifest.');
      assert(!record.consumed || consumed.includes(record.slot), 'A consumed attempt was absent from the durable launch ledger.');
      await save(record);
      records.push(record);
    }
    await ledger({ event: 'campaign-ready', manifestSha256, slots: records.map(({ slot }) => slot) });
    event('FROZEN', { output, manifestSha256, consumed });
    const latest = Math.max(0, ...consumed);
    for (const record of records) {
      if (consumed.includes(record.slot)) {
        if (record.status === 'started' || !record.consumed) {
          record.status = 'invalid';
          record.valid = false;
          record.consumed = true;
          record.excludedReason = 'The prior reserved launch was interrupted. No replacement launch was made.';
          await save(record);
        }
      } else if (record.slot < latest) {
        event('ORDER_BLOCKED', { slot: record.slot, reason: 'A later slot was already consumed.' });
      } else {
        await runSlot(record, manifest, manifestSha256, launcher, feature);
      }
    }
    await ledger({ event: 'campaign-finished', manifestSha256,
      statuses: records.map(({ slot, status, consumed: used }) => ({ slot, status, consumed: used })) });
  } finally {
    if (lock) {
      await lock.close();
      await unlink(useFile('campaign.lock'));
    }
    await Promise.all([
      new Promise((resolve) => local.close(resolve)),
      feature.server?.close(),
    ]);
  }
}

await main();
