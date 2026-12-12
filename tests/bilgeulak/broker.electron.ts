import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { app, protocol, session, webContents, type Session } from 'electron';
import { Broker, type Host, type Preview, type Receipt } from '../../src/main/bilgeulak/broker';
import { createPlatform } from '../../src/main/platform';
import { BrowserDataStore } from '../../src/main/services/data-store';
import { Library } from '../../src/main/services/library';

process.on('uncaughtException', error => { console.error(error); app.exit(1); });
const temp = realpathSync.native(__dirname);
assert.equal(dirname(temp), realpathSync.native(tmpdir()));
assert.match(basename(temp), /^sapifortis-bilgeulak-broker-/u);
const preloadPath = join(temp, 'test-preload.cjs');
writeFileSync(preloadPath, "require('electron').contextBridge.exposeInMainWorld('fixture',true);", { flag: 'wx' });
app.setPath('userData', temp);
app.setPath('sessionData', join(temp, 'Chromium'));
app.enableSandbox();
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([{ scheme: 'sapifortis-fixture', privileges: { secure: true, standard: true } }]);
const shellUrl = 'sapifortis-fixture://app/index.html';
const html = (name: string) => new Response('<!doctype html><title>Fixture ' + name + '</title><p>Local content</p>',
  { headers: { 'Content-Type': 'text/html' } });
const urls = ['https://youtube.com/one', 'https://music.youtube.com/two', 'https://news.example/three',
  'https://youtube.com.invalid/four', 'https://example.org/five?ref=youtube.com', 'https://news.example/six'];
const otherUrl = 'https://second.example/other';
const staleUrl = 'https://stale.example/changed';
const allowed = new Set([...urls, otherUrl, staleUrl]);
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
type State = { tabs: { id: string; loading: boolean; title: string; url: string; group?: string; muted: boolean }[]; activeId: string };

async function run() {
  await app.whenReady();
  const engine = JSON.parse(readFileSync('engine-lock.json', 'utf8'));
  assert.equal(process.versions.electron, engine.electron);
  assert.equal(process.versions.chrome, engine.chrome);
  session.defaultSession.protocol.handle('sapifortis-fixture', () => html('trusted'));
  const seen = new Set<Session>();
  const db = new BrowserDataStore(temp);
  const library = new Library(db);
  const browser = createPlatform({
    dataRoot: temp, preloadPath, shellUrl, hiddenTestWindow: true,
    extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'), notify: () => {},
    configureSession(partition) {
      if (seen.has(partition)) return;
      seen.add(partition);
      // Supply synthetic contents locally while keeping the hostnames used by the resolver.
      partition.protocol.handle('https', req => allowed.has(req.url)
        ? html(new URL(req.url).pathname.substring(1)) : new Response('', { status: 404 }));
    },
    shouldBlockRequest: details => !allowed.has(details.url),
  });
  const broker = new Broker();
  try {
    const window = await browser.openWindow({ url: urls[0] });
    assert.equal(window.isVisible(), false);
    const shell = webContents.getAllWebContents().find(w => browser.owns(w));
    assert.ok(shell);
    const call = (op: string, p = {}) => browser.handle(shell, op, p);
    const host: Host = {
      owner: 'synthetic',
      state: () => call('browser.state'),
      live: () => browser.agentView(shell),
      handle: async (op, p) => op.startsWith('library.')
        ? library.handle(browser.context(shell), op.split('.')[1], p) : call(op, p),
      open: async () => false, // shell panel rendering has its own integration suite
    };
    const settle = async (n: number, active?: string) => {
      for (let i = 0; i < 120; i++) {
        const state = await host.state() as State;
        const current = state.tabs.find(t => t.id === state.activeId);
        if (state.tabs.length === n && state.tabs.every(t => !t.loading && t.title.startsWith('Fixture ')) &&
            (!active || (current?.url === active && current.title === 'Fixture ' + new URL(active).pathname.substring(1))))
          return state;
        await delay(40);
      }
      throw Error('Synthetic tabs did not settle in the allotted time');
    };
    await settle(1);
    for (let i = 1; i < urls.length; i++) {
      await call('browser.open', { url: urls[i] });
      await settle(i + 1, urls[i]);
    }
    const second = await browser.openWindow({ url: otherUrl, empty: true });
    assert.equal(second.isVisible(), false);
    const other = webContents.getAllWebContents().find(w => w !== shell && browser.owns(w));
    assert.ok(other);
    const otherState = async () => (await browser.handle(other, 'browser.state', {}) as State).tabs.map(t => [t.id, t.url]);
    const original = await otherState();
    assert.equal(original.length, 1);
    assert.equal(original[0][1], otherUrl);

    const command = 'YouTube dışındaki bütün sekmeleri kapat.';
    const results: Array<Omit<Receipt, 'requestId'> & { action: string; scenario: string }> = [];
    const preview = async (text = command) => {
      const p = await broker.preview(host, text);
      assert.equal(p.status, 'preview_only');
      return p;
    };
    const accept = async (p: Preview, scenario: string, status: Receipt['status']) => {
      const { requestId, ...r } = await broker.confirm(host, p.requestId);
      assert.equal(requestId, p.requestId);
      assert.equal(r.status, status, scenario);
      results.push({ action: p.action, scenario, ...r });
      return r;
    };
    const p = await preview();
    assert.equal(p.targets.length, 4);
    assert.equal(p.kept.length, 2);
    assert.ok(broker.cancel(p.requestId, host.owner));
    await accept(p, 'cancel', 'expired');
    await settle(6);
    const stale = await preview();
    await call('browser.navigate', { url: staleUrl });
    await settle(6, staleUrl);
    await accept(stale, 'stale navigation', 'expired');
    await settle(6);
    await call('browser.navigate', { url: urls[5] });
    await settle(6, urls[5]);
    await accept(await preview('Bokmärk den här sidan'), 'bookmark', 'success');
    assert.equal(db.bookmarks(browser.context(shell).profileId)[0]?.url, urls[5]);
    const g = await accept(await preview('Group tabs matching "news"'), 'group', 'success');
    assert.equal(g.changed, 2);
    assert.equal((await settle(6)).tabs.filter(t => t.group === 'news').length, 2);
    const m = await accept(await preview('Mute all tabs except the current one.'), 'mute', 'success');
    assert.equal(m.changed, 5);
    const s = await settle(6);
    assert.ok(s.tabs.every(t => t.muted === (t.id !== s.activeId)));
    const close = await preview();
    const r = await accept(close, 'YouTube exception', 'success');
    assert.equal(r.changed, 4);
    assert.equal(r.kept, 2);
    await accept(close, 'duplicate', 'expired');
    assert.deepEqual((await settle(2)).tabs.map(t => t.url), urls.slice(0, 2));
    assert.deepEqual(await otherState(), original);

    const report = {
      kind: 'Hidden Electron source test. Native BrowserPlatform and Library, synthetic HTTPS documents, direct Broker. No LLM or renderer acceptance.',
      at: new Date().toISOString(), electron: process.versions.electron, chrome: process.versions.chrome,
      command: 'node tests/bilgeulak/run-broker.mjs', brokerSha256: sha('src/main/bilgeulak/broker.ts'),
      fixtureSha256: sha('tests/bilgeulak/broker.electron.ts'), bundleSha256: sha(__filename),
      results, otherWindowUnchanged: true, status: 'PASS',
    };
    const evidence = resolve('evidence/local/bilgeulak-v1/broker');
    mkdirSync(evidence, { recursive: true });
    writeFileSync(join(evidence, 'native.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally {
    broker.clear();
    browser.dispose();
    db.close();
  }
}

void run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
