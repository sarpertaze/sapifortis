import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const lock = JSON.parse(await readFile(path.join(root, 'engine-lock.json'), 'utf8'));
const packaged = process.argv.find(argument => argument.startsWith('--exe='))?.slice(6);
const features = process.argv.includes('--features');
const optionalTranslation = process.argv.includes('--optional-translation');
const headless = !process.argv.includes('--visible');
const integrated = process.argv.includes('--bilgeulak-integrated');
if (integrated) assert.ok(packaged && headless && !features && !optionalTranslation,
  'Use --bilgeulak-integrated with --exe=<packaged Sapifortis.exe> only');
const executable = packaged ?? path.join(root, '.cache', 'electron', lock.electron, 'electron.exe');
const evidence = path.join(root, 'evidence', 'local',
  integrated ? 'bilgeulak-integrated-smoke' : features ? 'feature-smoke' : packaged ? 'packaged-smoke' : 'prototype');
await mkdir(evidence, { recursive: true });

const originServer = createServer((request, response) => {
  if (!['/first', '/second', '/extra'].includes(request.url)) { response.writeHead(404).end(); return; }
  const page = request.url.slice(1);
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(`<title>Sapifortis fixture ${page}</title><h1>Real remote page ${page}</h1><a href="/second">Open second</a><button onclick="document.querySelector('output').textContent='clicked'">Probe</button><output></output>`);
});
if (!integrated) await new Promise(resolve => originServer.listen(0, '127.0.0.1', resolve));
const origin = integrated ? undefined : `http://127.0.0.1:${originServer.address().port}`;
let log = '';
let cdpOrigin;
let browserSocketUrl;
const args = ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--temporary-profile'];
if (headless) args.push('--hidden-test-window');
if (!packaged) args.unshift(root);
const child = spawn(executable, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let exited = false;
child.on('exit', () => { exited = true; });
child.on('error', error => { log += `\n${error.message}`; exited = true; });
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', buffer => {
    log = `${log}${buffer}`.slice(-30_000);
    const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/[^\s]+)/.exec(log);
    if (match) { browserSocketUrl = match[1]; cdpOrigin = `http://127.0.0.1:${match[2]}`; }
  });
}

async function until(description, work, timeout = 12_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (exited) throw new Error(`Sapifortis exited before ${description}\n${log}`);
    const condition = await work();
    if (condition) return condition;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}\n${log}`);
}

const sockets = new Set();
async function connect(url) {
  const socket = new WebSocket(url);
  sockets.add(socket);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Unresponsive local DevTools connection')), 2500);
    socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Local DevTools connection failed')); }, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const resolve = pending.get(message.id);
    if (resolve) resolve(message);
  });
  return async function call(method, params = {}, timeoutMs = 5000) {
    const id = sequence++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${method}`)); }, timeoutMs);
      pending.set(id, message => {
        clearTimeout(timeout);
        pending.delete(id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
}

async function target(url) {
  return until(url, async () => {
    const targets = await fetch(`${cdpOrigin}/json/list`).then(response => response.json());
    return targets.find(candidate => candidate.url === url && candidate.webSocketDebuggerUrl);
  });
}

async function evaluate(call, expression, timeoutMs) {
  const reply = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result.value;
}

const checks = [];
let runtime;
async function checkIntegrated(invoke) {
  const initial = await invoke('bilgeulak.status');
  assert.equal(initial.version, '1.0');
  assert.equal(initial.enabled, false);
  assert.equal(initial.agentAccess, false);
  assert.equal(initial.modelReady, true, 'Integrated Bilgeulak model unavailable');
  const pairs = ['tr', 'sv', 'fr', 'es'].flatMap(lang => ['en-' + lang, lang + '-en']);
  for (const pair of pairs) assert.ok(initial.installed.includes(pair), 'Missing local pair ' + pair);
  checks.push('Bilgeulak v1.0 ready with eight offline directions and agent access disabled');
  const previews = [];
  try {
    // Reuse product-pilot and v1-performance prompts. No action is ever confirmed.
    for (const [input, text] of Object.entries({
      en: 'Open settings', tr: 'Ayarları aç', sv: 'Öppna inställningar',
      fr: 'Ouvre les paramètres.', es: 'Abre la configuración.',
    })) {
      const state = await invoke('bilgeulak.settings', { enabled: true, input, output: input, agentAccess: false });
      assert.ok(state.enabled && state.modelReady && !state.agentAccess && state.input === input && state.output === input);
      if (input === 'en') {
        const help = await invoke('bilgeulak.ask', { text: 'My download stopped. How can I resume it?', helpOnly: true });
        assert.equal(help.status, 'help_answer');
        assert.deepEqual(help.sources.map(source => source.id), ['download-recovery']);
        assert.ok(help.text.trim() && help.sources[0].title.trim());
        checks.push('English local Help with download-recovery citation');
      }
      const reply = await invoke('bilgeulak.ask', { text });
      assert.equal(reply.status, 'preview_only', input + ' preview: ' + (reply.reason ?? reply.status));
      assert.equal(await invoke('bilgeulak.cancel', { requestId: reply.requestId }), true);
      assert.equal(reply.action, 'settings.open');
      assert.deepEqual(reply.targets, []);
      previews.push({ input, action: reply.action, canceled: true });
      checks.push(input + ' settings preview canceled');
    }
  } finally {
    const disabled = await invoke('bilgeulak.settings', { enabled: false, agentAccess: false });
    assert.ok(!disabled.enabled && !disabled.agentAccess);
  }
  return { version: initial.version, modelReady: initial.modelReady, installed: initial.installed, previews };
}

async function smoke() {
  await until('local DevTools endpoint', async () => cdpOrigin);
  const shell = await connect((await target('sapifortis://app/index.html')).webSocketDebuggerUrl);
  const invoke = (action, payload = {}) => evaluate(shell, `window.sapifortis.invoke(${JSON.stringify(action)}, ${JSON.stringify(payload)})`, integrated || action === 'translation.install' ? 100_000 : undefined);
  await until('trusted shell and React rendering', async () => {
    try { return await evaluate(shell, '!!window.sapifortis && document.querySelector("#root")?.childElementCount > 0'); }
    catch { return false; }
  });
  runtime = await invoke('runtime.info');
  assert.equal(runtime.versions.electron, lock.electron);
  assert.equal(runtime.versions.chrome, lock.chrome);
  assert.equal(runtime.versions.node, lock.node);
  if (lock.v8) assert.equal(runtime.versions.v8, lock.v8);
  assert.equal(runtime.arch, 'x64');
  if (headless) assert.equal((await invoke('browser.state')).windowVisible, false);
  assert.equal((await invoke('prefs.read')).locale, null);
  await invoke('prefs.update', { values: { locale: 'en-US' } });
  await until('first-run language selection to dismiss', async () => !await evaluate(shell, '!!document.querySelector(".onboarding-scrim")'));
  assert.equal((await invoke('prefs.read')).searchEngine, 'google');
  checks.push('actual runtime tuple, x64 trusted shell, fresh language choice and Google default');
  {
    const {profileId} = await invoke('browser.state');
    const status = await invoke('profile.file', {profile:profileId, op:'status'});
    assert.equal(status.error,undefined);
    assert.equal(status.file,undefined);
    assert.equal(status.trusted,false);
    assert.equal((await invoke('profile.file',{profile:profileId,op:'upload'})).error,'missing');
    assert.equal((await invoke('profile.file',{profile:profileId,op:'web'})).error,'missing');
    assert.equal((await invoke('profile.file',{profile:profileId+'-foreign',op:'status'})).error,'restricted');
    await assert.rejects(invoke('sync.status',{profile:profileId}));
    checks.push('profile archive defaults, manual Drive actions, retired sync API and profile boundary');
  }
  if (integrated) return { bilgeulak: await checkIntegrated(invoke) };
  if (!headless) {
    const home = await shell('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(evidence, 'home.png'), Buffer.from(home.data, 'base64'));
  }

  await invoke('browser.navigate', { url: `${origin}/first` });
  const page = await connect((await target(`${origin}/first`)).webSocketDebuggerUrl);
  await until('remote fixture DOM', async () => {
    try { return await evaluate(page, 'document.querySelector("h1")?.textContent === "Real remote page first"'); }
    catch { return false; }
  });
  assert.equal(await evaluate(page, 'typeof window.sapifortis'), 'undefined');
  if (!headless) {
    await page('Page.bringToFront').catch(() => undefined);
    await until('remote view to be presented', async () => {
      try { return await evaluate(page, 'window.innerWidth > 300 && window.innerHeight > 200'); }
      catch { return false; }
    });
    const center = await evaluate(page, `(() => { const b = document.querySelector('button').getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2}; })()`);
    await page('Input.dispatchMouseEvent', { type: 'mouseMoved', ...center });
    await page('Input.dispatchMouseEvent', { type: 'mousePressed', ...center, button: 'left', buttons: 1, clickCount: 1 });
    await page('Input.dispatchMouseEvent', { type: 'mouseReleased', ...center, button: 'left', buttons: 0, clickCount: 1 });
    await until('remote pointer input result', async () => await evaluate(page, 'document.querySelector("output").textContent') === 'clicked', 3500);
  }
  checks.push(headless ? 'real remote page in hidden test window with no application preload' : 'real remote page, no application preload, and genuine page click');

  await invoke('browser.navigate', { url: `${origin}/second` });
  await target(`${origin}/second`);
  await until('second navigation and available history', async () => {
    const state = await invoke('browser.state');
    return state.url === `${origin}/second` && state.canBack;
  });
  await invoke('browser.back');
  await target(`${origin}/first`);
  await until('back navigation and available forward history', async () => {
    const state = await invoke('browser.state');
    return state.url === `${origin}/first` && state.canForward;
  });
  await invoke('browser.forward');
  await target(`${origin}/second`);
  await until('forward navigation to commit', async () => (await invoke('browser.state')).url === `${origin}/second`);
  checks.push('back and forward traversed actual Chromium pages');

  await invoke('browser.open', { url: `${origin}/extra` });
  await target(`${origin}/extra`);
  const extra = await invoke('browser.state');
  assert.equal(extra.tabs.length, 2);
  await invoke('browser.select', { id: extra.tabs.find(tab => tab.id !== extra.activeId).id });
  assert.equal((await invoke('browser.state')).url, `${origin}/second`);
  await invoke('browser.close', { id: extra.activeId });
  assert.equal((await invoke('browser.state')).tabs.length, 1);
  await invoke('browser.reopen');
  await target(`${origin}/extra`);
  assert.equal((await invoke('browser.state')).tabs.length, 2);
  checks.push('new tab, select, close and reopen loaded real pages');

  const translations = [];
  if (features) {
    const privacy = await invoke('privacy.status');
    assert.equal(privacy.enabled, true);
    assert.equal(privacy.available, true);
    assert.equal(privacy.backend, 'Rust / Node-API');
    const bookmarkUrl = `${origin}/extra`;
    await invoke('library.addBookmark', { url: bookmarkUrl, title: 'Sapifortis fixture bookmark' });
    const bookmarks = await invoke('library.bookmarks');
    const bookmark = bookmarks.find(item => item.url === bookmarkUrl);
    assert.ok(bookmark);
    await invoke('library.removeBookmark', { id: bookmark.id });
    assert.equal((await invoke('library.bookmarks')).some(item => item.url === bookmarkUrl), false);
    checks.push('active Rust privacy module and real bookmark state round trip');

    for (const [source, target, text] of [
      ['en', 'tr', 'Good morning!'], ['tr', 'en', 'Günaydın!'],
      ['en', 'sv', 'I like reading books.'], ['sv', 'en', 'Jag läser en bok.'],
      ['tr', 'sv', 'Günaydın!'], ['sv', 'tr', 'Jag läser en bok.'],
    ]) {
      const translation = await invoke('translation.translate', { source, target, text });
      assert.ok(translation.text.trim() && translation.text !== text);
      assert.equal(translation.route.length, [source, target].includes('en') ? 1 : 2);
      translations.push({ source, target, ...translation });
    }
    checks.push('four embedded offline directions and two offline pivot directions through the app');

    if (optionalTranslation) {
      assert.equal((await invoke('translation.install', { pair: 'de-en' })).installed, true);
      const german = await invoke('translation.translate', { source: 'de', target: 'en', text: 'Guten Morgen! Ich lese ein Buch.' });
      assert.match(german.text, /morning|book/i);
      assert.equal((await invoke('translation.install', { pair: 'de-en', repair: true })).installed, true);
      assert.equal((await invoke('translation.remove', { pair: 'de-en' })).installed, false);
      await assert.rejects(invoke('translation.translate', { source: 'de', target: 'en', text: 'Guten Morgen!' }), /required offline translation/i);
      translations.push({ source: 'de', target: 'en', ...german });
      checks.push('optional translation publisher acquisition, verified repair, use and removal');
    }
  }

  return features ? { translations } : {};
}

try {
  const results = await smoke();
  const report = { passed: true, packaged: Boolean(packaged), headless, checkedAt: new Date().toISOString(), runtime, checks, ...results };
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2));
  console.log(`PASS ${checks.length} browser prototype checks. Electron ${runtime.versions.electron}; Chromium ${runtime.versions.chrome}.`);
} catch (error) {
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({ passed: false, checks, runtime, error: error.message }, null, 2));
  throw error;
} finally {
  if (!exited && browserSocketUrl) {
    const browser = await connect(browserSocketUrl).catch(() => undefined);
    if (browser) await Promise.race([browser('Browser.close').catch(() => {}), delay(800)]);
  }
  for (const socket of sockets) socket.close();
  if (originServer.listening) originServer.close();
  if (integrated) for (let i = 0; !exited && i < 30; i++) await delay(100);
  if (!exited) child.kill();
}
