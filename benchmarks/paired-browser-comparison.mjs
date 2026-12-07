import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify, parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const execute = promisify(execFile);
const shellUrl = 'sapifortis://app/renderer.html';
const sameProtocol = 'same-foreground-120';
const modeIds = ['epic-light', 'ultra-light', 'light', 'balanced', 'fast', 'ultra-fast'];
const ps = (command, args, timeout = 30_000) => execute('powershell.exe', [
  '-NoProfile', '-NonInteractive', command, ...args,
], { encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 24 * 1024 * 1024 });
const helper = (name) => fileURLToPath(new URL('./' + name, import.meta.url));
const median = (numbers) => {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return numbers.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const range = (values) => ({ median: median(values), min: Math.min(...values), max: Math.max(...values) });
const latency = (values) => values.length ? {
  count: values.length, p50: median(values), p95: [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1],
} : null;
const print = (event, details) => console.log(event, JSON.stringify(details));
const now = () => new Date().toISOString();
const assert = (condition, message) => { if (!condition) throw Error(message); };
const mainMix = [
  ['Wikipedia Solar System', 'https://en.wikipedia.org/wiki/Solar_System', 'Solar System'],
  ['GitHub TypeScript', 'https://github.com/microsoft/TypeScript', 'TypeScript'],
  ['arXiv 1706.03762', 'https://arxiv.org/abs/1706.03762', 'Attention Is All You Need'],
  ['PubMed', 'https://pubmed.ncbi.nlm.nih.gov/', 'PubMed'],
  ['MDN JavaScript Array', 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array', 'Array'],
  ['Microsoft Learn Windows', 'https://learn.microsoft.com/en-us/windows/', 'Windows'],
  ['NASA Solar System', 'https://science.nasa.gov/solar-system/', 'Solar System'],
  ['OpenStreetMap', 'https://www.openstreetmap.org/', 'OpenStreetMap'],
  ['Project Gutenberg 1342', 'https://www.gutenberg.org/ebooks/1342', 'Pride and Prejudice'],
  ['RFC 9110', 'https://www.rfc-editor.org/rfc/rfc9110.html', 'HTTP Semantics'],
];
const confirmationMix = [
  ['Wikipedia Earth', 'https://en.wikipedia.org/wiki/Earth', 'Earth'],
  ['GitHub Rust', 'https://github.com/rust-lang/rust', 'Rust'],
  ['MDN CSS Grid', 'https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Grid_layout', 'Grid'],
  ['NASA Mars', 'https://science.nasa.gov/mars/', 'Mars'],
  ['RFC 9112', 'https://www.rfc-editor.org/rfc/rfc9112.html', 'HTTP/1.1'],
  ['Python Tutorial', 'https://docs.python.org/3/tutorial/', 'Python'],
  ['W3C CSS', 'https://www.w3.org/Style/CSS/', 'CSS'],
  ['Linux kernel docs', 'https://docs.kernel.org/', 'Linux'],
  ['Open Library', 'https://openlibrary.org/', 'Open Library'],
  ['Project Gutenberg 11', 'https://www.gutenberg.org/ebooks/11', 'Wonderland'],
];
const crossChecks = {
  interactive: [['OpenStreetMap', 'https://www.openstreetmap.org/', 'OpenStreetMap']],
  ads: [['The Guardian', 'https://www.theguardian.com/international', 'The Guardian']],
};
const pageMetrics = `(marker) => {
  const nav = performance.getEntriesByType('navigation')[0];
  const paint = performance.getEntriesByName('first-contentful-paint')[0];
  const text = document.body?.innerText.trim() ?? '';
  const element = document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
  return {
    url: location.href, title: document.title, ready: document.readyState, visible: document.visibilityState === 'visible',
    width: innerWidth, height: innerHeight, dpr: devicePixelRatio, status: nav?.responseStatus, firstPaint: paint?.startTime,
    timeOrigin: performance.timeOrigin, textLength: text.length, markerFound: text.toLowerCase().includes(marker.toLowerCase()),
    interactive: text.length >= 80 && Boolean(element) && (document.links.length > 0 || location.hostname === '127.0.0.1'),
  };
}`;

function connection(endpoint, port) {
  const url = new URL(endpoint);
  assert(url.protocol === 'ws:' && url.hostname === '127.0.0.1' && Number(url.port) === port &&
    url.pathname.startsWith('/devtools/') && !url.username && !url.password, 'Unexpected debugging socket address.');
  const socket = new WebSocket(url);
  const listeners = new Map();
  const pending = new Map();
  let sequence = 0;
  const opened = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(Error('Could not connect to the local debugging socket.')); }, 5000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(Error('Local debugging socket error.')); }, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) pending.get(message.id)?.(message);
    else for (const listener of listeners.get(message.method) ?? []) listener(message.params);
  });
  socket.addEventListener('close', () => {
    for (const handler of pending.values()) handler({ error: { message: 'Local debugging socket closed.' } });
  });
  return {
    async send(method, params = {}) {
      await opened;
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' timed out.')); }, 6000);
        pending.set(id, (reply) => {
          clearTimeout(timer);
          pending.delete(id);
          if (reply.error) reject(Error(method + ': ' + reply.error.message));
          else resolve(reply.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, listener) {
      const set = listeners.get(method) ?? new Set();
      listeners.set(method, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    close() { socket.close(); },
  };
}

async function poll(read, check, description, timeout = 25_000) {
  const deadline = performance.now() + timeout;
  let last;
  do {
    try {
      last = await read();
      if (check(last)) return last;
    } catch (error) { last = { error: error.message }; }
    await delay(240);
  } while (performance.now() < deadline);
  throw Error(description + ': ' + JSON.stringify(last));
}

async function sha256(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function identity(executable, browser) {
  const resolved = await realpath(executable);
  const filename = path.basename(resolved).toLowerCase();
  assert(filename === browser + '.exe', 'Wrong executable for the requested browser: ' + resolved);
  const res = path.join(path.dirname(resolved), 'resources');
  const hashes = { executable: await sha256(resolved) };
  if (browser === 'sapifortis') {
    for (const name of ['app.asar', 'sapifortis-core.node', 'sapifortis-network.txt']) {
      hashes[name] = await sha256(path.join(res, name));
    }
  }
  const { stdout } = await ps('-Command', [
    "(Get-Item -LiteralPath '" + resolved.replace(/'/g, "''") + "').VersionInfo | Select-Object FileVersion,ProductVersion,FileDescription,CompanyName | ConvertTo-Json -Compress",
  ]);
  return { executable: resolved, hashes, fileVersionInfo: JSON.parse(stdout) };
}

function localLauncher() {
  const server = createServer((request, reply) => {
    const fixture = /^\/(fixture|held-out)\/([1-9][0-9]{0,2})$/u.exec(request.url);
    if (request.url !== '/control' && !fixture) return reply.writeHead(404).end();
    const title = fixture ? 'Windows browser ' + fixture[1] + ' ' + fixture[2] : 'Windows browser measurement control';
    const response = '<!doctype html><meta charset=utf-8><title>' + title +
      '</title><h1>' + title + '</h1><p>' + 'A local fixed paint and memory control. '.repeat(fixture?.[1] === 'held-out' ? 180 : 6) +
      '</p><button>Fixture control</button><a href="/control">Other fixture page</a>';
    reply.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(response);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function dedicatedProcessArguments(browser, temp, port, launcher, options) {
  const debugging = ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port];
  return browser !== 'sapifortis'
    ? [...debugging, '--user-data-dir=' + path.join(temp, 'profile'), '--no-first-run',
      '--no-default-browser-check', '--window-size=1320,890', '--new-window', launcher]
    : [...debugging, ...options, '--temporary-profile', '--open=' + launcher];
}

async function localJson(session, route) {
  const response = await fetch('http://127.0.0.1:' + session.port + route, { signal: AbortSignal.timeout(2500) });
  assert(response.ok, 'Local debugging HTTP error ' + response.status);
  return response.json();
}

async function withTarget(session, target, operation) {
  const client = connection(target.webSocketDebuggerUrl, session.port);
  try { return await operation(client); }
  finally { client.close(); }
}

async function evaluate(session, target, expression) {
  return withTarget(session, target, async (client) => {
    const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.result.description ?? 'Page probe failed.');
    return result.result.value;
  });
}

const pages = async (session) => (await localJson(session, '/json/list')).filter((item) => item.type === 'page');
async function shell(session, expression) {
  const target = (await pages(session)).find((item) => item.url === shellUrl);
  assert(target, 'The dedicated Sapifortis shell target is unavailable.');
  return evaluate(session, target, expression);
}

async function invoke(session, action) {
  const result = await shell(session, 'window.sapifortis.invoke(' + JSON.stringify(action) + ')');
  assert(result?.ok, 'Sapifortis tab action failed: ' + JSON.stringify({ action, result }));
}

const shellState = (session, displayOnly = true) => shell(session, [
  'window.sapifortis.getState(' + (displayOnly ? '"display"' : '') + ').then(state => ({ active: state.activeTabId,',
  '  tabs: state.tabs.map(({ id, url, loading, discarded, error, lifecycle, protections }) => ({ id, url, loading, discarded, error, lifecycle, protections })),',
  '  privacy: state.privacy, mode: state.settings.memoryMode, split: state.splitTabId,',
  '  pressure: state.memory?.pressure ?? null, extensionCount: state.extensions.length }))',
].join('\n'));

function samePage(actual, expected) {
  try {
    const observed = new URL(actual);
    const reference = new URL(expected);
    return observed.origin === reference.origin &&
      observed.pathname.replace(/\/$/, '') === reference.pathname.replace(/\/$/, '');
  } catch { return false; }
}

async function pageReady(session, site, targetId, excluded = new Set()) {
  const [name, expected, marker] = site;
  return poll(async () => {
    const target = (await pages(session)).find((item) =>
      !excluded.has(item.id) && (targetId ? item.id === targetId : samePage(item.url, expected)));
    if (!target) return { expected, targetId };
    const metrics = await evaluate(session, target, '(' + pageMetrics + ')(' + JSON.stringify(marker) + ')');
    return { ...metrics, targetId: target.id, valid: samePage(metrics.url, expected) && metrics.ready === 'complete' &&
      metrics.title && metrics.status >= 200 && metrics.status < 400 && metrics.firstPaint > 0 &&
      metrics.visible && metrics.width > 0 && metrics.height > 0 && metrics.markerFound && metrics.interactive };
  }, (result) => result.valid, name + ' did not pass foreground page readiness', 35_000);
}

async function nativeWindow(session, changes = {}) {
  const { width = 0, height = 0, action = 'inspect' } = changes;
  const { stdout } = await ps('-File', [helper('windows-browser-window.ps1'), '-RootId', String(session.child.pid),
    '-WidthChangeCss', String(width), '-HeightChangeCss', String(height), '-Action', action]);
  return JSON.parse(stdout);
}

async function runBrowser(session, build, launcher, options, beforeLaunch) {
  session.temp = await mkdtemp(path.join(os.tmpdir(), 'sap-browser-paired-'));
  session.port = await freePort();
  const args = dedicatedProcessArguments(session.browser, session.temp, session.port, launcher, options);
  const env = { ...process.env, TEMP: session.temp, TMP: session.temp };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SAPIFORTIS_TEST_PROFILE;
  if (beforeLaunch) await beforeLaunch(args);
  const launchTime = performance.now();
  session.child = spawn(build.executable, args, { env, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    session.child.once('spawn', resolve);
    session.child.once('error', reject);
  });
  session.record.launch = { rootPid: session.child.pid, at: now(), arguments: args };
  session.launchTime = launchTime;
  session.executable = build.executable;
  const version = await poll(() => localJson(session, '/json/version'), (value) => value.webSocketDebuggerUrl,
    'The packaged browser did not expose its local debugging port');
  session.root = connection(version.webSocketDebuggerUrl, session.port);
  const processInfo = await session.root.send('SystemInfo.getProcessInfo');
  assert(processInfo.processInfo.some((process) => process.type === 'browser' && process.id === session.child.pid),
    'The debugging root does not belong to the process the runner launched.');
  session.record.runtime = {
    ...Object.fromEntries(Object.entries(version).filter(([key]) => key !== 'webSocketDebuggerUrl')),
    ...await session.root.send('Browser.getVersion'),
  };
  session.record.launch.debuggingAvailableMs = performance.now() - launchTime;
}

async function closeBrowser(session) {
  const child = session.child;
  let cleanupError;
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    try {
      await nativeWindow(session, { action: 'close' });
      await poll(async () => child.exitCode !== null || child.signalCode !== null, Boolean, 'Browser exit', 6000);
    } catch {
      try {
        await execute('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        session.record.cleanup = 'Terminated runner-owned process tree after graceful close failed.';
      } catch (error) { cleanupError = error.message; }
    }
  }
  session.root?.close();
  if (session.temp) {
    const temp = await realpath(session.temp);
    const parent = await realpath(os.tmpdir());
    assert(path.dirname(temp).toLowerCase() === parent.toLowerCase() && /^sap-browser-paired-[A-Za-z0-9-]+$/.test(path.basename(temp)),
      'Disposable profile path failed its cleanup guard.');
    if (!cleanupError) await rm(temp, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
  }
  if (cleanupError) throw Error('Runner-owned process cleanup failed: ' + cleanupError);
}

async function fitViewport(session, tab, site, viewport) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const observation = await pageReady(session, site, tab.targetId);
    const width = viewport.width - observation.width;
    const height = viewport.height - observation.height;
    const window = await nativeWindow(session, { width, height, action: 'activate' });
    if (Math.abs(width) <= 2 && Math.abs(height) <= 2 && window.foreground) return { page: observation, window };
    await delay(420);
  }
  throw Error('The browser window could not reach the common foreground content viewport.');
}

async function selectTab(session, tab) {
  if (session.browser !== 'sapifortis') {
    await session.root.send('Target.activateTarget', { targetId: tab.targetId });
  } else {
    await invoke(session, { type: 'tabs:select', id: tab.appId });
  }
}

async function closeTab(session, tab) {
  if (session.browser !== 'sapifortis') {
    const result = await session.root.send('Target.closeTarget', { targetId: tab.targetId });
    assert(result.success, session.browser + ' could not close a test tab.');
  } else await invoke(session, { type: 'tabs:close', id: tab.appId });
}

async function setupWorkload(session, sites, launcher, viewport, mode, hooks = {}) {
  const controlSite = ['Local paint control', launcher, 'Windows browser measurement control'];
  const control = await pageReady(session, controlSite);
  session.record.launch.usablePageMs = performance.now() - session.launchTime;
  session.record.control = control;
  const initiallyFitted = await fitViewport(session, control, controlSite, viewport);
  if (session.browser === 'sapifortis') {
    if (hooks.applyMode) await hooks.applyMode(mode);
    else if (mode && mode !== 'balanced') await invoke(session, { type: 'settings', patch: { memoryMode: mode } });
    session.record.runtimeSettings = await shellState(session, false);
    if (mode) assert(session.record.runtimeSettings.mode === mode, 'The selected SAME profile was not applied.');
  }
  if (sites.length === 1 && sites[0][1] === launcher) {
    session.record.viewport = initiallyFitted.window;
    return [{ site: controlSite, ...initiallyFitted.page, appId: session.record.runtimeSettings?.active }];
  }
  control.appId = session.record.runtimeSettings?.active;
  const result = [];
  const knownTargets = new Set([control.targetId]);
  session.record.initialTabs = result;
  for (const site of sites) {
    const [, url] = site;
    let targetId;
    let appId;
    if (session.browser !== 'sapifortis') {
      ({ targetId } = await session.root.send('Target.createTarget', { url, background: false, newWindow: false }));
      await session.root.send('Target.activateTarget', { targetId });
    } else {
      await invoke(session, { type: 'tabs:new', url });
      appId = (await shellState(session)).active;
    }
    let ready = await pageReady(session, site, targetId, knownTargets);
    if (!result.length) {
      await closeTab(session, control);
      await poll(() => pages(session), (targets) => targets.every((target) => target.id !== control.targetId),
        'The launcher remained open after its close action', 3000);
      session.record.launcherClosedAt = now();
      const fitted = await fitViewport(session, ready, site, viewport);
      session.record.viewport = fitted.window;
      ready = fitted.page;
    }
    const windowId = session.browser !== 'sapifortis'
      ? (await session.root.send('Browser.getWindowForTarget', { targetId: ready.targetId })).windowId : undefined;
    assert(!result.length || windowId === result[0].windowId, 'A test page opened in a separate browser window.');
    result.push({ site, appId, windowId, ...ready });
    knownTargets.add(ready.targetId);
    if (hooks.onVisit) await hooks.onVisit(result.at(-1), result.length);
    print('READY', { browser: session.browser, site: site[0], viewport: [ready.width, ready.height], firstPaintMs: ready.firstPaint });
  }
  return result;
}

async function exactTabs(session, intended) {
  const targets = (await pages(session)).filter((entry) => entry.url !== shellUrl);
  const expected = new Set(intended.map((tab) => tab.targetId));
  assert(targets.length === expected.size && targets.every((entry) => expected.has(entry.id)),
    'Open page count or identity changed: ' + JSON.stringify(targets.map(({ id, url }) => ({ id, url }))));
  if (session.browser === 'sapifortis') {
    const { tabs } = await shellState(session);
    assert(tabs.length === intended.length && tabs.every((tab) => !tab.discarded && !tab.loading && !tab.error &&
      intended.some((expected) => expected.appId === tab.id && samePage(tab.url, expected.site[1]))),
    'Sapifortis reported an extra, unloaded, or unavailable tab: ' + JSON.stringify(tabs));
  }
}

async function retainedTabs(session, tabs, viewport, allowReplacement = false) {
  if (!allowReplacement) await exactTabs(session, tabs);
  const checked = [];
  for (const tab of tabs) {
    const switchedAt = performance.now();
    await selectTab(session, tab);
    const existing = (await pages(session)).some((page) => page.id === tab.targetId);
    const replace = allowReplacement && !existing && session.browser === 'sapifortis';
    const excluded = new Set(replace ? tabs.filter((entry) => entry !== tab).map((entry) => entry.targetId) : []);
    const observation = await pageReady(session, tab.site, replace ? undefined : tab.targetId, excluded);
    const check = { ...observation, switchedInMs: performance.now() - switchedAt, reloaded: observation.timeOrigin !== tab.timeOrigin,
      priorTargetId: tab.targetId, appId: tab.appId, site: tab.site };
    checked.push(check);
    assert((allowReplacement || !check.reloaded) && Math.abs(observation.width - viewport.width) <= 2 &&
      Math.abs(observation.height - viewport.height) <= 2 && observation.dpr === tabs[0].dpr,
    tab.site[0] + ' reloaded or changed viewport: ' + JSON.stringify(check));
  }
  return checked;
}

async function tabCheckpoint(session, intended) {
  const targets = (await pages(session)).filter((entry) => entry.url !== shellUrl);
  const observedAt = now();
  if (session.browser !== 'sapifortis') return {
    observedAt, pressure: null, logicalCount: null, observedTargetCount: targets.length,
    tabs: intended.map((tab) => ({ targetId: tab.targetId, state: 'unknown', protections: null,
      eligibleIdleMs: null, targetListed: targets.some(({ id }) => id === tab.targetId) })),
  };
  const state = await shellState(session, false);
  assert(state.tabs.length === intended.length && state.tabs.every((tab) =>
    intended.some((previous) => previous.appId === tab.id && samePage(tab.url, previous.site[1]))),
  'Logical Sapifortis tabs changed during the settle or sampling window.');
  assert(state.active === intended.at(-1).appId && state.tabs.find((tab) => tab.id === state.active)?.lifecycle === 'visible',
    'The stable foreground Sapifortis page was not visible.');
  return {
    observedAt, pressure: state.pressure, logicalCount: state.tabs.length, observedTargetCount: targets.length,
    tabs: state.tabs.map((tab) => ({ appId: tab.id, state: tab.lifecycle ?? 'unknown', protections: tab.protections ?? null,
      eligibleIdleMs: null, visiblePane: tab.id === state.active ? 'primary' : tab.id === state.split ? 'split' : null })),
  };
}

async function pageInputCheck(session, tab) {
  const target = (await pages(session)).find((page) => page.id === tab.targetId);
  assert(target, 'The interaction target disappeared.');
  return withTarget(session, target, async (client) => {
    const evaluateInPage = async (expression) => {
      const result = await client.send('Runtime.evaluate', { expression, returnByValue: true });
      return result.result.value;
    };
    const input = (method, params) => client.send('Input.' + method, params);
    const wheel = (deltaY) => input('dispatchMouseEvent', {
      type: 'mouseWheel', x: Math.floor(tab.width / 2), y: Math.floor(tab.height / 2), deltaX: 0, deltaY,
    });
    const prior = await evaluateInPage('({ y: scrollY, max: document.scrollingElement.scrollHeight-innerHeight })');
    if (prior.max >= 32 && tab.site[0] !== 'OpenStreetMap') {
      const distance = prior.y + 160 <= prior.max ? 160 : -160;
      await wheel(distance);
      const scrolled = await poll(() => evaluateInPage('scrollY'), (y) => Number.isFinite(y) && y !== prior.y, 'Scroll did not move the document', 1800);
      await wheel(prior.y - scrolled);
      const restored = await poll(() => evaluateInPage('scrollY'), (y) => Math.abs(y - prior.y) <= 2, 'Scroll position was not restored', 1800);
      return { type: 'scrollAndRestore', initialY: prior.y, movedY: scrolled, restoredY: restored };
    }
    const focus = 'document.activeElement?.tagName + ":" + (document.activeElement?.getAttribute("href") || document.activeElement?.ariaLabel || "")';
    const initial = await evaluateInPage(focus);
    const tabKey = async (modifiers = 0) => {
      const event = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers };
      await input('dispatchKeyEvent', { type: 'keyDown', ...event });
      await input('dispatchKeyEvent', { type: 'keyUp', ...event });
    };
    await tabKey();
    const moved = await poll(() => evaluateInPage(focus), (element) => element !== initial, 'Tab input did not move focus', 1800);
    await tabKey(8);
    const restored = (await evaluateInPage(focus)) === initial;
    return { type: 'focusTraversal', focusChanged: moved !== initial, initialFocusRestored: restored };
  });
}

async function pageUse(session, tabs) {
  const checks = [];
  for (const tab of tabs) {
    await selectTab(session, tab);
    const started = performance.now();
    try {
      checks.push({ site: tab.site[0], ...await pageInputCheck(session, tab), stimulusAndReadbackMs: performance.now() - started });
    } catch (error) { checks.push({ site: tab.site[0], error: error.message }); }
  }
  return checks;
}

async function windowsSamples(session, protocol, kind) {
  const { sampleCount, cadence, settle } = protocol;
  const wait = kind === 'headline' ? settle : kind === 'background' ? 300_000 : kind === 'recovery' ? 10_000 : 0;
  const args = ['-RootId', String(session.child.pid), '-Samples', String(sampleCount),
    '-DelayMilliseconds', String(cadence), '-SettleMilliseconds', String(wait)];
  if (session.creationUtc) args.push('-RootCreationUtc', session.creationUtc);
  const watchForeground = kind === 'headline';
  if (watchForeground) args.push('-WatchForeground');
  if (watchForeground && protocol.name === sameProtocol) args.push('-StrictForeground',
    '-TargetStartUtc', session.sampleAt, '-ExpectedExecutable', session.executable,
    '-OwnedDirectory', session.temp, '-Port', String(session.port));
  const timeout = (watchForeground ? 2 * wait : wait) + sampleCount * cadence + 30_000;
  const { stdout } = await ps('-File', [helper('browser-process-sample.ps1'), ...args], timeout);
  const samples = JSON.parse(stdout);
  session.creationUtc = samples[0]?.rootCreationUtc;
  const row = { requestedWaitMs: wait, cadenceMs: cadence, samples };
  session.record.windows[kind] = row;
  assert(samples.length === sampleCount, 'Windows sampling did not return all samples.');
  if (watchForeground) {
    assert(samples.every((sample) => sample.foregroundAtStart && sample.foregroundAtEnd),
      'The test browser was out of the foreground during at least one timed counter sample.');
    if (protocol.name === sameProtocol) {
      const delayFromTarget = Date.parse(samples[0].startUtc) - Date.parse(session.sampleAt);
      row.initialDriftMs = delayFromTarget;
      assert(Math.abs(delayFromTarget) <= 500 && samples.every((sample) => sample.foregroundRecoveries === 0),
        'The foreground sample missed the fixed start deadline or used focus recovery.');
    }
  }
  for (const sample of samples) {
    const returned = sample.processes.map((process) => process.pid);
    assert(new Set(returned).size === returned.length && !sample.missingPids.length &&
      returned.length === sample.discoveredPids.length && returned.every((pid) => sample.discoveredPids.includes(pid)),
    'A Windows sample did not account for exactly the discovered process tree: ' + JSON.stringify(sample));
  }
  const late = samples.some((sample, index) => index && Math.abs(sample.startElapsedMs - samples[index - 1].startElapsedMs - cadence) > cadence * 0.3);
  assert(!late, 'Windows counters did not maintain the required cadence.');
  if (kind === 'headline' && session.browser === 'sapifortis' && protocol.sapifortisOptions.length) {
    row.v8ArgumentEvidence = samples.map((sample) => ({
      present: sample.processes.filter((process) => process.v8OptimizeForSizeArgument).map((process) => process.pid),
      rendererPids: sample.processes.filter((process) => process.type === 'renderer').map((process) => process.pid),
    }));
    assert(row.v8ArgumentEvidence.every(({ present, rendererPids }) => present.includes(session.child.pid) &&
      rendererPids.length && rendererPids.every((pid) => present.includes(pid))),
    'Windows did not observe the diagnostic V8 argument on the root and all sampled renderer command lines.');
  }
  return row;
}

async function frameProcessMap(session) {
  const categories = 'blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline';
  const events = [];
  const markingErrors = [];
  const markerTargets = new Map();
  const release = session.root.on('Tracing.dataCollected', (params) => events.push(...params.value));
  try {
    await session.root.send('Tracing.start', { categories, transferMode: 'ReportEvents' });
    for (const target of (await pages(session)).filter((entry) => entry.url === shellUrl || /^https?:/.test(entry.url))) {
      const marker = 'sapifortis-benchmark-renderer-' + randomUUID();
      const label = JSON.stringify(marker);
      markerTargets.set(marker, target);
      try {
        await evaluate(session, target, 'performance.mark(' + label + '); performance.clearMarks(' + label + '); true');
      } catch (error) { markingErrors.push({ url: target.url, error: error.message }); }
    }
    let unsubscribe;
    const complete = new Promise((resolve) => { unsubscribe = session.root.on('Tracing.tracingComplete', resolve); });
    try {
      await session.root.send('Tracing.end');
      await Promise.race([complete, delay(4000).then(() => { throw Error('CDP renderer trace did not complete.'); })]);
    } finally { unsubscribe(); }
  } finally { release(); }
  const frames = new Map();
  const processIds = new Map();
  const marks = new Map();
  for (const event of events) {
    const data = event.args?.data;
    if (event.name === 'TracingStartedInBrowser') for (const frame of data?.frames ?? []) frames.set(frame.frame, frame);
    if (event.name === 'FrameCommittedInBrowser' && data?.frame) frames.set(data.frame, data);
    if (event.name === 'ProcessReadyInBrowser' && data?.processPseudoId) processIds.set(data.processPseudoId, data.processId);
    if (markerTargets.has(event.name) && Number.isInteger(event.pid) && event.pid > 0) {
      const target = markerTargets.get(event.name);
      marks.set(target.id, { targetId: target.id, pid: event.pid, url: target.url });
    }
  }
  return {
    eventCount: events.length, markingErrors, marks: [...marks.values()],
    frames: [...frames.values()].map(({ frame, parent, processId, processPseudoId, url }) => ({
      frame, parent, pid: processId ?? processIds.get(processPseudoId) ?? null, url,
    })),
  };
}

const metrics = ['privateResident', 'privateCommit', 'workingSet'];
function classify(row, record) {
  if (row.pid === record.launch.rootPid) return 'main';
  if (row.type === 'gpu-process') return 'gpu';
  if (row.utility === 'network.mojom.NetworkService') return 'network';
  if (row.extensionProcess) return 'extension';
  if (row.type === 'utility') return 'otherUtility';
  if (row.type === 'crashpad-handler') return 'crashReporter';
  if (row.type === 'renderer') {
    const identity = record.attribution?.joinedProcesses.find((process) => process.pid === row.pid && process.creationUtc === row.creationUtc);
    const urls = identity?.urls ?? [];
    if (urls.some((url) => url === shellUrl)) return urls.length > 1 ? 'sharedShellAndPageRenderer' : 'trustedShellRenderer';
    if (urls.some((url) => /^https?:/.test(url))) {
      if (identity.topLevelFrames > 1) return 'sharedPageRenderer';
      if (identity.topLevelFrames === 0) return 'pageSubframeRenderer';
      return 'pageRenderer';
    }
    return 'unmappedRenderer';
  }
  return 'unknown';
}

function reconcile(record, row) {
  for (const sample of row.samples) {
    const groups = {};
    const totals = Object.fromEntries(metrics.map((key) => [key, 0]));
    for (const process of sample.processes) {
      const role = process.role = classify(process, record);
      const group = groups[role] ??= { count: 0, ...Object.fromEntries(metrics.map((key) => [key, 0])) };
      group.count++;
      for (const key of metrics) {
        assert(Number.isSafeInteger(process[key]) && process[key] >= 0, 'Invalid Windows counter value.');
        totals[key] += process[key];
        group[key] += process[key];
      }
    }
    for (const key of metrics) assert(Object.values(groups).reduce((total, group) => total + group[key], 0) === totals[key],
      'Windows process group reconciliation failed.');
    sample.groups = groups;
    sample.totals = totals;
  }
  row.summary = Object.fromEntries(metrics.map((key) => [key + 'MiB', range(row.samples.map((sample) => sample.totals[key] / 2 ** 20))]));
  row.bytes = Object.fromEntries(metrics.map((key) => [key, range(row.samples.map((sample) => sample.totals[key]))]));
  row.hostCpuPercent = [];
  for (let index = 1; index < row.samples.length; index++) {
    const earlier = row.samples[index - 1];
    const later = row.samples[index];
    const interval = later.startElapsedMs - earlier.startElapsedMs;
    const prior = new Map(earlier.processes.map((process) => [`${process.pid}:${process.creationUtc}`, process.cpu100ns]));
    const deltas = later.processes.map((process) =>
      process.cpu100ns - (prior.get(`${process.pid}:${process.creationUtc}`) ?? NaN));
    row.hostCpuPercent.push(deltas.length === prior.size && deltas.every((delta) => Number.isSafeInteger(delta) && delta >= 0)
      ? 100 * deltas.reduce((total, delta) => total + delta, 0) / (interval * 10_000 * os.availableParallelism()) : null);
  }
  const groups = new Set(row.samples.flatMap((sample) => Object.keys(sample.groups)));
  row.groupSummaryMiB = Object.fromEntries([...groups].sort().map((group) => [
    group, Object.fromEntries(metrics.map((key) => [key, range(row.samples.map((sample) => (sample.groups[group]?.[key] ?? 0) / 2 ** 20))])),
  ]));
}

async function attribute(session, sample) {
  const observations = await session.root.send('SystemInfo.getProcessInfo');
  let trace;
  const traceErrors = [];
  for (let attempt = 0; attempt < 2 && !trace; attempt++) {
    try {
      const observed = await frameProcessMap(session);
      if (!observed.marks.length && !observed.frames.length) throw Error('No renderer-to-PID trace events were returned.');
      trace = observed;
    } catch (error) {
      traceErrors.push(error.message);
      await session.root.send('Tracing.end').catch(() => undefined);
    }
  }
  if (!trace) session.record.attributionError = traceErrors.join(' | ');
  trace ??= { frames: [], marks: [], markingErrors: [] };
  let electronMetrics;
  let electronMetricsError;
  if (session.browser === 'sapifortis') {
    try {
      await invoke(session, { type: 'panel', panel: 'resources' });
      await invoke(session, { type: 'resources:refresh' });
      electronMetrics = await shell(session, 'window.sapifortis.getState().then(state => state.resources)');
    } catch (error) { electronMetricsError = error.message; }
    finally { await invoke(session, { type: 'panel', panel: 'browse' }); }
  }
  const inventory = await windowsSamples(session, { sampleCount: 1, cadence: 1000 }, 'attribution');
  const live = inventory.samples[0].processes;
  const joinedProcesses = live.map((process) => {
    const frames = trace.frames.filter((frame) => frame.pid === process.pid);
    const marks = trace.marks.filter((mark) => mark.pid === process.pid);
    return {
      pid: process.pid, creationUtc: process.creationUtc,
      cdpType: observations.processInfo.find(({ id }) => id === process.pid)?.type ?? null,
      electronType: electronMetrics?.find(({ pid }) => pid === process.pid)?.type ?? null,
      topLevelFrames: Math.max(marks.length, frames.filter((frame) => !frame.parent).length),
      urls: [...new Set([...marks, ...frames].map((entry) => entry.url).filter(Boolean))],
    };
  });
  session.record.attribution = {
    method: 'Chromium browser tracing with short-lived User Timing marks, SystemInfo and Sapifortis app.getAppMetrics after headline timing',
    observations, ...trace, traceErrors, electronMetrics, electronMetricsError, joinedProcesses,
  };
  const included = new Set(sample.samples.at(-1).processes.map((process) => process.pid));
  const unaccounted = observations.processInfo.filter(({ id, type }) => !included.has(id) && type !== 'renderer');
  assert(!unaccounted.length, 'Browser debugging inventory found stable helpers outside the final measured process tree: ' + JSON.stringify(unaccounted));
}

async function removeExtraTabs(session, tabs) {
  for (const tab of tabs.slice(1).reverse()) {
    await closeTab(session, tab);
  }
  await selectTab(session, tabs[0]);
  await pageReady(session, tabs[0].site, tabs[0].targetId);
  await exactTabs(session, tabs.slice(0, 1));
}

function pairedResult(attempt, comparator) {
  const byBrowser = Object.fromEntries(attempt.runs.map((run) => [run.browser, run]));
  const comparatorBytes = byBrowser[comparator].windows.headline.bytes.privateResident.median;
  const sapifortisBytes = byBrowser.sapifortis.windows.headline.bytes.privateResident.median;
  const comparatorSwitch = byBrowser[comparator].latencyMs.switchToReady;
  const sapifortisSwitch = byBrowser.sapifortis.latencyMs.switchToReady;
  assert(comparatorBytes > 0, 'The comparator pair denominator is invalid.');
  return {
    comparatorBytes, sapifortisBytes,
    [comparator + 'MiB']: comparatorBytes / 2 ** 20, sapifortisMiB: sapifortisBytes / 2 ** 20,
    savingsPercent: 100 * (comparatorBytes - sapifortisBytes) / comparatorBytes,
    memoryIndex: 100 * sapifortisBytes / comparatorBytes,
    switchPerformanceIndex: comparatorSwitch?.count === sapifortisSwitch?.count && comparatorSwitch?.p50 > 0 && sapifortisSwitch?.p50 > 0
      ? 100 * comparatorSwitch.p50 / sapifortisSwitch.p50 : null,
    ramCeiling10MiB: comparatorBytes * 0.9 / 2 ** 20,
    ramCeiling15MiB: comparatorBytes * 0.85 / 2 ** 20,
  };
}

function pairedSummary(workload, requestedRounds) {
  const results = workload.attempts.filter((attempt) => attempt.valid && attempt.pair).map((attempt) => attempt.pair);
  const summary = { validPairs: results.length, requestedRounds };
  if (results.length) {
    for (const key of Object.keys(results[0])) {
      const values = results.map((pair) => pair[key]).filter(Number.isFinite);
      summary[key] = values.length ? { ...range(values), count: values.length } : null;
    }
  }
  return summary;
}

async function hostState() {
  const { stdout } = await ps('-Command', [
    '$display = @(Get-CimInstance Win32_VideoController | Select-Object Name,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate);'
    + ' $power = ((powercfg /getactivescheme) -join " ").Trim();'
    + ' $active = @(Get-Process brave,Sapifortis,chrome,msedge,firefox -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,SessionId);'
    + ' [pscustomobject]@{ display = $display; power = $power; otherBrowsers = $active } | ConvertTo-Json -Depth 4 -Compress',
  ]);
  return JSON.parse(stdout);
}

async function testRun(launcher, sites, record, builds, protocol, checkpoint) {
  const session = { browser: record.browser, record };
  try {
    const current = await hostState();
    assert(current.otherBrowsers.length === 0, 'Other desktop browsers were active before launch: ' + JSON.stringify(current.otherBrowsers));
    assert(current.power === protocol.power, 'The host changed its configured Windows power scheme.');
    assert(JSON.stringify(current.display) === JSON.stringify(protocol.display), 'The Windows display inventory changed.');
    record.hostFreePhysicalMemoryBytes = { beforeLaunch: os.freemem() };
    await runBrowser(session, builds[record.browser], launcher, protocol.sapifortisOptions);
    print('OPEN', { browser: session.browser, pid: session.child.pid, started: record.launch.at });
    const tabs = await setupWorkload(session, sites, launcher, protocol.viewport, protocol.mode);
    const lastVisit = performance.now();
    record.preSettle = now();
    record.initialTabs = tabs;
    await exactTabs(session, tabs);
    assert(tabs.every((tab) => Math.abs(tab.width - protocol.viewport.width) <= 2 && Math.abs(tab.height - protocol.viewport.height) <= 2),
      'A site opened with a differing viewport.');
    if (record.browser !== 'sapifortis') record.runtimeSettings = {
      flags: 'Clean ordinary profile, first-run flags in launch record. Hardware acceleration and isolation remain at defaults.',
      defaultBlocker: record.browser === 'brave' ? 'Shipped Shields preferences unchanged' : 'Shipped defaults unchanged',
      memorySaver: 'Fresh defaults unchanged. Effective background state is unverified.',
    };
    else delete record.runtimeSettings.tabs;
    session.sampleAt = new Date(Date.parse(record.preSettle) + protocol.settle).toISOString();
    await checkpoint();
    print('SETTLING', { browser: session.browser, at: record.preSettle, milliseconds: protocol.settle, tabs: tabs.length });
    let headline;
    if (protocol.name === sameProtocol) {
      const cancelling = new AbortController();
      const stateAtStart = delay(Math.max(0, lastVisit + protocol.settle - performance.now()), undefined, { signal: cancelling.signal })
        .then(() => tabCheckpoint(session, tabs));
      const sample = windowsSamples(session, protocol, 'headline');
      void sample.catch(() => cancelling.abort());
      const [measure, started] = await Promise.allSettled([sample, stateAtStart]);
      if (measure.status === 'rejected') throw measure.reason;
      if (started.status === 'rejected') throw started.reason;
      headline = measure.value;
      record.tabStates = { sampleStart: started.value, sampleEnd: await tabCheckpoint(session, tabs) };
      const inventory = await session.root.send('SystemInfo.getProcessInfo');
      const sampled = new Set(headline.samples.flatMap((row) => row.processes.map((process) => process.pid)));
      assert(inventory.processInfo.every(({ id, type }) => sampled.has(id) || type === 'renderer'),
        'Stable Chromium helpers were absent from the process census.');
      record.energy = null;
    } else headline = await windowsSamples(session, protocol, 'headline');
    record.hostFreePhysicalMemoryBytes.afterHeadline = os.freemem();
    record.steadyProcessSnapshotAt = now();
    await checkpoint();
    record.afterSampleWindow = await nativeWindow(session);
    if (!record.afterSampleWindow.foreground) {
      assert(protocol.name !== sameProtocol, 'The test window lost foreground at the sample boundary.');
      record.retentionWindow = await nativeWindow(session, { action: 'restore' });
      assert(record.retentionWindow.foreground, 'The browser could not regain foreground for the tab retention checks.');
    }
    record.retention = await retainedTabs(session, tabs, protocol.viewport, protocol.contract === 'mode-native');
    await exactTabs(session, record.retention);
    if (protocol.background) {
      record.backgroundProtocol = 'Browser window minimized for five minutes with the original tabs open. Separate from the visible headline.';
      try {
        record.backgroundStartWindow = await nativeWindow(session, { action: 'minimize' });
        assert(record.backgroundStartWindow.minimized, 'The browser did not minimize.');
        await windowsSamples(session, protocol, 'background');
        record.backgroundEndWindow = await nativeWindow(session);
        assert(record.backgroundEndWindow.minimized, 'The browser was no longer minimized after the background interval.');
        record.backgroundRestoredWindow = await nativeWindow(session, { action: 'restore' });
        record.backgroundRetention = await retainedTabs(session, tabs, protocol.viewport);
      } catch (error) {
        record.backgroundError = error.message;
        if (record.backgroundStartWindow?.minimized && !record.backgroundRestoredWindow) {
          try { record.backgroundRestoredWindow = await nativeWindow(session, { action: 'restore' }); }
          catch (restoreError) { record.backgroundError += ' Restore: ' + restoreError.message; }
        }
      }
    }
    if (protocol.name !== sameProtocol || protocol.diagnosticTrace) {
      try { await attribute(session, headline); }
      catch (error) { record.attributionError = error.message; }
    }
    for (const row of Object.values(record.windows)) reconcile(record, row);
    if (sites[0][1] !== launcher) record.pageUse = await pageUse(session, record.retention);
    record.latencyMs = {
      switchToReady: latency(record.retention.filter((tab) => !tab.reloaded).map((tab) => tab.switchedInMs)),
      reopenToReady: latency(record.retention.filter((tab) => tab.reloaded).map((tab) => tab.switchedInMs)),
      interaction: latency((record.pageUse ?? []).flatMap((entry) => entry.stimulusAndReadbackMs ?? [])),
    };
    if (tabs.length > 1 && protocol.recovery) {
      await removeExtraTabs(session, tabs);
      const recovery = await windowsSamples(session, protocol, 'recovery');
      reconcile(record, recovery);
    }
    record.valid = true;
    print('RESULT', { browser: record.browser, headline: headline.summary, attributionError: record.attributionError });
  } catch (error) {
    record.excludedReason = error.message;
    print('EXCLUDED', { browser: record.browser, reason: record.excludedReason });
  } finally {
    try { await closeBrowser(session); }
    catch (error) { record.cleanupError = error.message; }
    record.finished = now();
    await checkpoint();
  }
  if (record.cleanupError) throw Error(record.cleanupError);
}

async function main() {
  const { values } = parseArgs({ options: {
    'sapifortis-exe': { type: 'string', default: 'release/0.9.0-beta.2/win-unpacked/Sapifortis.exe' },
    'brave-exe': { type: 'string', default: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' },
    'chrome-exe': { type: 'string', default: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
    comparator: { type: 'string', default: 'brave' },
    protocol: { type: 'string', default: 'historical-foreground' },
    mode: { type: 'string' },
    contract: { type: 'string', default: 'mode-native' },
    'tab-count': { type: 'string', default: '10' },
    'diagnostic-trace': { type: 'boolean', default: false },
    output: { type: 'string' },
    browser: { type: 'string', default: 'pair' },
    workload: { type: 'string', default: 'headline' },
    mix: { type: 'string', default: 'main' },
    rounds: { type: 'string', default: '7' },
    'max-attempts': { type: 'string' },
    'settle-ms': { type: 'string' },
    'cadence-ms': { type: 'string', default: '2000' },
    'viewport-width': { type: 'string', default: '1280' },
    'viewport-height': { type: 'string', default: '680' },
    background: { type: 'boolean', default: false },
    recovery: { type: 'boolean', default: true },
    'brave-first': { type: 'boolean', default: true },
    'sapifortis-v8-optimize-for-size': { type: 'boolean', default: false },
    help: { type: 'boolean' },
  }, args: process.argv.slice(3), allowNegative: true });
  if (values.help) {
    console.log('node benchmarks/browser-comparison.mjs paired --output <new.json> [--protocol same-foreground-120] [--contract mode-native|fully-retained] [--mode balanced|epic-light|ultra-light|light|fast|ultra-fast] [--comparator brave|chrome] [--workload headline|one|ten|scale|fixture|cross-origin|held-out|control|interactive|ads] [--tab-count 1|5|10|25|50|100] [--mix main|confirmation] [--browser pair|brave|chrome|sapifortis] [--rounds 7] [--max-attempts 10] [--no-recovery] [--sapifortis-exe <packaged Sapifortis.exe>] [--brave-exe <Brave.exe>] [--chrome-exe <Chrome.exe>]');
    return;
  }
  assert(process.platform === 'win32', 'The paired runner requires the Windows process counters and a visible interactive Windows session.');
  const { browser, workload, mix } = values;
  const named = values.protocol === sameProtocol;
  const comparator = browser === 'chrome' ? 'chrome' : values.comparator;
  const count = Number(values['tab-count']);
  const mode = values.mode ?? (named && browser !== comparator ? 'balanced' : undefined);
  const rounds = Number(values.rounds);
  const maxAttempts = Number(values['max-attempts'] ?? rounds + 3);
  const settle = Number(values['settle-ms'] ?? (named ? 120_000 : 60_000));
  const cadence = Number(values['cadence-ms']);
  const width = Number(values['viewport-width']);
  const height = Number(values['viewport-height']);
  assert(['pair', 'sapifortis', 'brave', 'chrome'].includes(browser) &&
    ['headline', 'one', 'ten', 'control', 'interactive', 'ads', 'scale', 'fixture', 'cross-origin', 'held-out'].includes(workload)
    && ['brave', 'chrome'].includes(comparator) && (['pair', 'sapifortis', comparator].includes(browser))
    && [sameProtocol, 'historical-foreground'].includes(values.protocol)
    && ['mode-native', 'fully-retained'].includes(values.contract) &&
    (mode === undefined || modeIds.includes(mode)) && [1, 5, 10, 25, 50, 100].includes(count)
    && ['main', 'confirmation'].includes(mix) && Number.isInteger(rounds) && rounds >= 1 && rounds <= 40 &&
    Number.isInteger(maxAttempts) && maxAttempts >= rounds && maxAttempts <= 80 &&
    Number.isInteger(settle) && settle >= 0 && settle <= 360_000 &&
    [1000, 2000].includes(cadence) &&
    Number.isInteger(width) && width >= 850 && width <= 2000 && Number.isInteger(height) && height >= 650 && height <= 1200,
  'Invalid benchmark input. See --help.');
  assert(!named || (settle === 120_000 && cadence === 2000 && !values.background), 'The SAME foreground protocol requires 120 seconds, two-second cadence, and a visible window.');
  const options = values['sapifortis-v8-optimize-for-size'] ? ['--js-flags=--optimize-for-size'] : [];
  assert(browser !== comparator || !options.length, 'The V8 diagnostic requires a Sapifortis run.');
  const evidenceMode = options.length ? 'diagnostic-v8-optimize-for-size'
    : named ? values['diagnostic-trace'] ? 'diagnostic-tracing' :
      rounds >= 7 && browser === 'pair' && workload === 'ten' ? 'primary-cohort' : 'screening'
    : settle !== 60_000 || workload === 'control' ? 'diagnostic' : 'default-settings';
  const output = path.resolve(values.output ?? path.join('evidence/ram-optimization/live', evidenceMode + '-' + now().replace(/[:.]/g, '-') + '.json'));
  assert(path.extname(output).toLowerCase() === '.json', 'Output must be a new JSON file.');
  const builds = {};
  if (browser !== 'sapifortis') builds[comparator] = await identity(values[comparator + '-exe'], comparator);
  if (browser !== comparator) builds.sapifortis = await identity(values['sapifortis-exe'], 'sapifortis');
  const windows = await hostState();
  const protocol = {
    name: values.protocol, contract: named ? values.contract : 'fully-retained', mode,
    sampleCount: 7, cadence, settle, viewport: { width, height }, power: windows.power, display: windows.display,
    diagnosticTrace: values['diagnostic-trace'],
    indexes: {
      reference: comparator, referenceValue: 100,
      memory: '100 × Sapifortis / reference private working-set bytes (lower means less resident memory)',
      switchPerformance: '100 × reference / Sapifortis p50 retained-tab switch-to-ready milliseconds (higher means faster)',
    },
    sapifortisOptions: options,
    background: values.background, recovery: values.recovery,
    invalidIf: [
      'Missing or extra page, wrong origin/path, status outside 200–399, incomplete navigation, no expected content, no foreground paint or unusable page viewport',
      'Logical workload changed, or a fully-retained page reloaded, or a reactivated page exceeded the two-CSS-pixel viewport tolerance',
      'Desktop browser already running, power scheme switched, or tested window could not be sized and made foreground',
      'Foreground could not be held for the settling window or was absent at a counter sample boundary',
      'Missing or duplicate Windows process counters, missing root, or more than 30% deviation from scheduled sample cadence',
      'Pair has a failed browser half or mismatched device pixel ratio',
    ],
  };
  const evidence = {
    schema: 2, started: now(), workload, mix, rounds, browser, builds, protocol, evidenceMode, comparator,
    benchmarkTools: Object.fromEntries(await Promise.all([
      'paired-browser-comparison.mjs', 'browser-process-sample.ps1', 'windows-browser-window.ps1',
    ].map(async (name) => [name, await sha256(helper(name))]))),
    hardware: { os: os.release(), cpu: os.cpus()[0].model, logicalCpu: os.availableParallelism(), physicalMemoryBytes: os.totalmem(), ...windows },
    workloads: {},
  };
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  async function checkpoint() {
    const next = output + '.next';
    await writeFile(next, JSON.stringify(evidence, null, 2) + '\n');
    await rename(next, output);
  }
  const local = await localLauncher();
  const alternate = await localLauncher();
  const launcher = 'http://127.0.0.1:' + local.address().port + '/control';
  const mixSites = mix === 'main' ? mainMix : confirmationMix;
  const fixtures = (suite, cross = false) => Array.from({ length: count }, (_, index) => {
    const origin = 'http://127.0.0.1:' + ((cross && index % 2 ? alternate : local).address().port);
    const title = 'Windows browser ' + suite + ' ' + (index + 1);
    return [title, origin + '/' + suite + '/' + (index + 1), title];
  });
  const extension = [...mixSites, ...(mix === 'main' ? confirmationMix : mainMix)];
  const scale = Array.from({ length: count }, (_, index) => {
    const site = extension[index % extension.length];
    return index < extension.length ? site : [site[0] + ' #' + (index + 1), site[1] + '#tab-' + (index + 1), site[2]];
  });
  const plans = {
    one: mixSites.slice(0, 1), ten: mixSites, scale, fixture: fixtures('fixture'),
    'cross-origin': fixtures('fixture', true), 'held-out': fixtures('held-out', true),
    control: [['Local paint control', launcher]], ...crossChecks,
  };
  let shortfall = false;
  try {
    for (const name of workload === 'headline' ? ['one', 'ten'] : [workload]) {
      const sites = plans[name];
      const plan = evidence.workloads[name] = { sites, attempts: [] };
      let valid = 0;
      for (let index = 1; index <= maxAttempts && valid < rounds; index++) {
        const reverse = (index % 2 === 0) === values['brave-first'];
        const order = browser === 'pair' ? reverse ? ['sapifortis', comparator] : [comparator, 'sapifortis'] : [browser];
        const attempt = { attempt: index, order, runs: [], valid: false };
        plan.attempts.push(attempt);
        for (const entry of order) {
          const run = { browser: entry, windows: {}, valid: false };
          attempt.runs.push(run);
          await testRun(launcher, sites, run, builds, protocol, checkpoint);
        }
        attempt.valid = attempt.runs.every((run) => run.valid) &&
          new Set(attempt.runs.map((run) => run.initialTabs?.[0]?.dpr)).size === 1;
        if (attempt.valid) {
          valid++;
          if (order.length === 2) attempt.pair = pairedResult(attempt, comparator);
        } else {
          attempt.excludedReason = attempt.runs.map((run) => run.excludedReason).filter(Boolean).join(' | ') ||
            'Device pixel ratios differed between browser halves.';
        }
        plan.summary = { validRunsOrPairs: valid, ...pairedSummary(plan, rounds) };
        await checkpoint();
        print('ROUND', { workload: name, ...Object.fromEntries(Object.entries(attempt).filter(([key]) => key !== 'runs')) });
      }
      if (valid < rounds) shortfall = true;
    }
  } finally {
    evidence.finished = now();
    await checkpoint();
    await Promise.all([local, alternate].map((server) => new Promise((resolve) => server.close(resolve))));
  }
  print('EVIDENCE', { output, shortfall, summaries: Object.fromEntries(Object.entries(evidence.workloads).map(([key, value]) => [key, value.summary])) });
  if (shortfall) process.exitCode = 1;
}

export {
  assert, connection, delay, evaluate, hostState, identity, invoke, latency, localLauncher, mainMix, nativeWindow, now,
  pageInputCheck, pageReady, pages, poll, ps, runBrowser, samePage, selectTab, setupWorkload,
  sha256, shell, shellUrl, closeBrowser, withTarget,
};

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase()) await main();
