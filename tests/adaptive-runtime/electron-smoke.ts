import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { app, dialog, webContents } from 'electron';
import type { Action, ActionResult } from '../../src/shared/contracts';
import { registerChromeScheme } from '../../src/main/chrome-protocol';
import { Desktop } from '../../src/main/desktop';
import { Vault } from '../../src/main/vault';
import type { BrowserTab } from '../../src/main/window';

const [temporary, project] = process.argv.slice(2);
app.setPath('userData', temporary);
app.setPath('sessionData', join(temporary, 'Chromium'));
registerChromeScheme();

async function until(predicate: () => boolean | Promise<boolean>, label: string, timeout = 5000) {
  const limit = performance.now() + timeout;
  while (performance.now() < limit) {
    if (await predicate()) return;
    await delay(30);
  }
  throw Error(`Timed out waiting for ${label}`);
}

function listening(server: ReturnType<typeof createServer>): Promise<string> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () =>
    resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
}

async function run() {
  await app.whenReady();
  for (const option of ['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'remote-debugging-port']) {
    assert.equal(app.commandLine.hasSwitch(option), false);
  }
  const other = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<input id="cross-draft" aria-label="Draft">');
  });
  const otherOrigin = await listening(other);
  const methods: string[] = [];
  const fixtureRequests = new Map<string, string[]>();
  const server = createServer((request, response) => {
    if (request.url === '/result') methods.push(request.method ?? '');
    const route = request.url ?? '';
    response.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'memory_fixture=kept; Path=/; SameSite=Lax',
      'Cache-Control': 'no-store' });
    if (route === '/qualified' || route === '/veto' || route === '/muted' || route === '/lazy-slot') {
      const visits = fixtureRequests.get(route) ?? [];
      visits.push(request.method ?? '');
      fixtureRequests.set(route, visits);
      response.end(`<!doctype html><title>Fixture ${route}</title><button>Activate fixture</button>`);
      return;
    }
    response.end(`<!doctype html><title>Adaptive runtime fixture</title><h1>Adaptive runtime fixture</h1>
        <form method="post" action="/result"><input id="draft" name="draft" autocomplete="off"></form>
        <iframe src="${otherOrigin}/fixture"></iframe><script>window.ticks=0; setInterval(()=>window.ticks++,250)</script>`);
  });
  const origin = await listening(server);
  const vault = new Vault(temporary);
  const data = vault.load();
  data.workspaces[0].tabs = Array.from({ length: 100 }, (_, index) => ({
    id: `tab-${index}`, url: `${origin}/tab-${index}`, title: '', pinned: false, group: '', parentId: null,
  }));
  data.workspaces[0].activeTabId = 'tab-0';
  data.workspaces[0].splitTabId = 'tab-1';
  data.workspaces.push({
    id: 'isolated-fixture', name: 'Isolated inactivity fixture', isolated: true, activeTabId: 'isolated-home', splitTabId: null,
    tabs: [
      { id: 'isolated-home', url: '', title: '', pinned: false, group: '', parentId: null },
      { id: 'isolated-lazy', url: `${origin}/lazy-slot`, title: 'Lazy slot', pinned: false, group: '', parentId: null },
    ],
  });
  data.keepActiveTabs = ['saved/isolated-fixture/isolated-lazy'];
  vault.save(data);
  vault.close();
  // Only these exact disposable fixture documents have known state.
  const qualifiedUrls = new Set(['/qualified', '/veto', '/muted'].map((route) => `${origin}${route}`));
  const desktop = new Desktop(temporary, project, (contents) => qualifiedUrls.has(contents.getURL()));
  const window = desktop.createWindow();
  const invoke = (action: Action): Promise<ActionResult> =>
    window.shell.webContents.executeJavaScript(`window.sapifortis.invoke(${JSON.stringify(action)})`);
  const ok = async (action: Action) => {
    const result = await invoke(action);
    assert.equal(result.ok, true, result.message ?? action.type);
  };
  const committed = (tab: BrowserTab, url: string) => tab.state.url === url && !tab.state.loading && !tab.state.error;
  const tabState = (tab: BrowserTab) => window.snapshot().tabs.find(({ id }) => id === tab.state.id)!;
  const open = async (route: string) => {
    const url = `${origin}${route}`;
    await ok({ type: 'tabs:new', url });
    const tab = window.active!;
    await until(() => committed(tab, url) && tabState(tab).lifecycle === 'visible', `visible ${route}`);
    return tab;
  };
  const original = window.tab('tab-0')!;
  const next = window.tab('tab-1')!;

  async function verifyInactivity() {
    await ok({ type: 'workspace:select', id: 'isolated-fixture' });
    const lazy = window.tab('isolated-lazy')!;
    assert.equal(tabState(lazy).lifecycle, 'lazy');
    assert.equal(tabState(lazy).keepActive, 'parked');
    assert.equal(window.snapshot().keepActive.capacity, 0);
    assert.equal(tabState(lazy).lifecycle, 'lazy');
    assert.equal(lazy.view, null);
    assert.equal(fixtureRequests.has('/lazy-slot'), false);
    await ok({ type: 'tabs:keepActive', id: lazy.state.id, enabled: false });
    console.log('PASS a stored legacy assignment stayed parked and its isolated workspace tab stayed lazy');

    const qualified = await open('/qualified');
    const qualifiedContents = qualified.view!.webContents;
    const firstContentsId = qualifiedContents.id;
    const originalSession = qualifiedContents.session;
    assert.notEqual(originalSession, desktop.getProfile('shared').session);
    await originalSession.cookies.set({ url: origin, name: 'inactivity_partition', value: 'isolated' });
    await ok({ type: 'tabs:pin', id: qualified.state.id });
    await ok({ type: 'tabs:group', id: qualified.state.id, name: 'Fixture group' });
    await ok({ type: 'tabs:protect', id: qualified.state.id, enabled: true });
    const foreground = await open('/foreground');
    const placement = window.snapshot().tabs.findIndex(({ id }) => id === qualified.state.id);
    await ok({ type: 'tabs:split', id: qualified.state.id });
    await until(() => tabState(qualified).lifecycle === 'visible', 'qualified page in a visible split pane');
    await delay(5150);
    assert.equal(tabState(qualified).eligibleIdleMs, null);
    assert.equal(qualified.view!.webContents.id, firstContentsId);
    await ok({ type: 'tabs:unsplit' });
    await until(() => (tabState(qualified).eligibleIdleMs ?? -1) >= 3500, 'continuous qualified background interval');
    assert.equal(qualifiedContents.isDestroyed(), false);
    await until(() => tabState(qualified).lifecycle === 'inactive', 'background page disposed at Epic Light timeout');
    assert.equal(qualifiedContents.isDestroyed(), true);
    assert.equal(webContents.fromId(firstContentsId), undefined);
    assert.equal(desktop.pages.has(firstContentsId), false);
    assert.equal(window.snapshot().tabs[placement].id, qualified.state.id);
    assert.equal(tabState(qualified).title, 'Fixture /qualified');
    assert.equal(tabState(qualified).url, `${origin}/qualified`);
    assert.equal(tabState(qualified).group, 'Fixture group');
    assert.equal(tabState(qualified).pinned, true);
    assert.equal(tabState(qualified).protected, true);

    await until(() => window.shell.webContents.executeJavaScript(`
      [...document.querySelectorAll('.tab-select')].some((entry) => entry.title.startsWith('Fixture /qualified') && entry.title.includes('Inactive'))
    `), 'accessible Inactive label');
    await window.shell.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('.tab-select')].find((entry) => entry.title.startsWith('Fixture /qualified'));
      tab.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      tab.focus();
      if (document.activeElement !== tab) throw Error('Inactive tab did not receive keyboard focus');
    })()`);
    assert.equal(window.active, foreground);
    assert.equal(tabState(qualified).lifecycle, 'inactive');
    assert.deepEqual(fixtureRequests.get('/qualified'), ['GET']);
    await ok({ type: 'tabs:select', id: qualified.state.id });
    await until(() => committed(qualified, `${origin}/qualified`) && tabState(qualified).lifecycle === 'visible', 'explicit inactive page reopen');
    assert.notEqual(qualified.view!.webContents.id, firstContentsId);
    assert.equal(qualified.view!.webContents.session, originalSession);
    assert.match(await qualified.view!.webContents.executeJavaScript('document.cookie'), /inactivity_partition=isolated/);
    assert.deepEqual(fixtureRequests.get('/qualified'), ['GET', 'GET']);
    assert.equal([...desktop.pages.values()].filter(({ tab }) => tab === qualified).length, 1);
    console.log('PASS qualified page remained live in a split pane, became inactive after a fresh Epic Light interval and reopened exactly once in its isolated session');

    const reopenedContents = qualified.view!.webContents;
    window.win.minimize();
    await until(() => window.win.isMinimized() && tabState(qualified).lifecycle === 'hidden' &&
      (tabState(qualified).eligibleIdleMs ?? -1) >= 2500, 'selected page accrues idle time while its window is minimized');
    window.win.restore();
    await until(() => tabState(qualified).lifecycle === 'visible' && tabState(qualified).eligibleIdleMs === null,
      'restored visible window cancels the pending deadline');
    await delay(2600);
    assert.equal(qualified.view!.webContents, reopenedContents);
    assert.equal(reopenedContents.isDestroyed(), false);
    assert.deepEqual(fixtureRequests.get('/qualified'), ['GET', 'GET']);
    console.log('PASS minimizing a window started the selected page timer and restoring visibility canceled it');

    const veto = await open('/veto');
    const vetoContents = veto.view!.webContents;
    let vetoEvents = 0;
    vetoContents.on('will-prevent-unload', () => { ++vetoEvents; });
    assert.equal(await vetoContents.executeJavaScript(`(() => {
      window.onbeforeunload = (event) => { event.preventDefault(); event.returnValue = ''; };
      return navigator.userActivation.hasBeenActive;
    })()`, true), true);
    const muted = await open('/muted');
    const mutedContents = muted.view!.webContents;
    await mutedContents.executeJavaScript(`(async () => {
      const canvas = document.body.appendChild(document.createElement('canvas'));
      const painter = canvas.getContext('2d');
      const video = document.body.appendChild(document.createElement('video'));
      video.muted = true;
      video.srcObject = canvas.captureStream(10);
      setInterval(() => {
        painter.fillStyle = painter.fillStyle === '#006600' ? '#000066' : '#006600';
        painter.fillRect(0, 0, 100, 100);
      }, 100);
      await video.play();
    })()`, true);
    await until(() => tabState(muted).protections.includes('media'), 'muted video playback signal');
    await ok({ type: 'tabs:select', id: foreground.state.id });
    const mutedHiddenAt = performance.now();
    await until(() => vetoEvents === 1, 'native beforeunload veto', 8000);
    assert.equal(vetoContents.isDestroyed(), false);
    assert.equal(tabState(veto).lifecycle, 'hidden');
    assert.equal(tabState(veto).eligibleIdleMs, null);
    await delay(Math.max(0, mutedHiddenAt + 5100 - performance.now()));
    assert.equal(mutedContents.isDestroyed(), false);
    assert.equal(mutedContents.isCurrentlyAudible(), false);
    assert.equal(tabState(muted).eligibleIdleMs, null);
    assert.equal(await mutedContents.executeJavaScript('!document.querySelector("video").paused'), true);
    await mutedContents.executeJavaScript('document.querySelector("video").pause()');
    await until(() => (tabState(muted).eligibleIdleMs ?? -1) >= 3500, 'fresh interval after playback pauses');
    assert.equal(mutedContents.isDestroyed(), false);
    await until(() => tabState(muted).lifecycle === 'inactive', 'paused page disposal after a full interval');
    assert.equal(mutedContents.isDestroyed(), true);
    assert.equal(vetoEvents, 1);
    assert.equal(vetoContents.isDestroyed(), false);
    console.log('PASS real beforeunload veto retained contents and muted playback protected a qualified background page through its timeout');

    await ok({ type: 'workspace:select', id: 'personal' });
  }

  try {
    try {
      await until(() => window.win.isVisible() && committed(original, `${origin}/tab-0`) &&
        committed(next, `${origin}/tab-1`), 'visible saved panes', 12_000);
    } catch (error) {
      const state = window.snapshot();
      console.error(JSON.stringify({ visible: window.win.isVisible(), active: state.activeTabId, split: state.splitTabId,
        pages: desktop.pages.size, started: state.tabs.slice(0, 2).map(({ lifecycle, loading, error }) => ({ lifecycle, loading, error })) }));
      throw error;
    }
    assert.equal(window.snapshot().settings.memoryMode, 'epic-light');
    assert.equal(window.snapshot().tabs.filter((tab) => tab.lifecycle === 'lazy').length, 98);
    assert.equal(desktop.pages.size, 2);
    console.log('PASS 100 restored logical tabs, two live panes, 98 lazy pages');
    await ok({ type: 'tabs:unsplit' });
    const page = original.view!.webContents;
    await page.executeJavaScript('document.getElementById("draft").value="unsaved fixture"');
    const initial = await page.executeJavaScript('[performance.timeOrigin, window.ticks]');
    const cross = page.mainFrame.frames.find((frame) => frame.url.startsWith(otherOrigin));
    assert.ok(cross);
    await cross.executeJavaScript('document.querySelector("#cross-draft").value = "cross-origin unsaved fixture"');
    await ok({ type: 'tabs:select', id: next.state.id });
    assert.equal(page.isBeingCaptured(), false);
    const protectedUntil = performance.now() + 61_000;
    await verifyInactivity();
    await delay(Math.max(0, protectedUntil - performance.now()));
    const current = await page.executeJavaScript('[performance.timeOrigin, window.ticks, document.getElementById("draft").value]');
    assert.equal(current[0], initial[0]);
    assert.ok(current[1] > initial[1]);
    assert.equal(current[2], 'unsaved fixture');
    assert.equal(await cross.executeJavaScript('document.querySelector("#cross-draft").value'), 'cross-origin unsaved fixture');
    assert.equal(tabState(original).eligibleIdleMs, null);
    assert.equal(window.snapshot().tabs.find((tab) => tab.id === original.state.id)?.lifecycle, 'hidden');
    console.log('PASS protected unknown page retained an active timer, unsaved form and cross-origin frame past 60 seconds');

    dialog.showMessageBox = async () => {
      await page.loadURL(`${origin}/changed`);
      return { response: 1, checkboxChecked: false };
    };
    assert.equal((await invoke({ type: 'tabs:discard', id: original.state.id })).ok, false);
    await until(() => committed(original, `${origin}/changed`), 'post-dialog navigation');
    await page.executeJavaScript('document.forms[0].requestSubmit()');
    await until(() => committed(original, `${origin}/result`), 'post submission');
    assert.deepEqual(methods, ['POST']);

    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    const contentsId = page.id;
    await ok({ type: 'tabs:discard', id: original.state.id });
    await until(() => !webContents.fromId(contentsId), 'old WebContents disposal');
    assert.equal(window.snapshot().tabs.find((tab) => tab.id === original.state.id)?.lifecycle, 'discarded');
    await ok({ type: 'tabs:select', id: original.state.id });
    await until(() => committed(original, `${origin}/result`), 'restored document');
    assert.notEqual(original.view!.webContents.id, contentsId);
    assert.equal(original.view!.webContents.session, desktop.getProfile('shared').session);
    assert.match(await original.view!.webContents.executeJavaScript('document.cookie'), /memory_fixture=kept/);
    assert.deepEqual(methods, ['POST', 'GET']);
    console.log('PASS confirmed unload rechecked navigation, disposed old view and restored with GET in the original session');

    const nativeVerification = desktop.windowsResources.verifyWindowsUser;
    assert.ok(nativeVerification);
    const invalidHandle = Buffer.alloc(process.arch === 'x64' ? 8 : 4);
    invalidHandle[0] = 1;
    assert.equal(await nativeVerification(invalidHandle, 'Disposable fixture'), 'unavailable');
    const nativeLock = desktop.windowsResources.verifyWindowsUnlock;
    assert.ok(nativeLock);
    assert.equal(await nativeLock(invalidHandle), 'unavailable');
    const lockAvailable = desktop.windowsResources.windowsLockVerificationAvailable;
    assert.ok(lockAvailable);
    console.log(`Windows lock verification probe available: ${lockAvailable(window.win.getNativeWindowHandle())}`);
    let chosen = join(temporary, 'fixture-history.json');
    let output = join(temporary, 'export-history.json');
    const at = Date.now();
    await writeFile(chosen, JSON.stringify({ format: 'sapifortis-history', version: 1,
      visits: [{ url: `${origin}/imported?fixture=redacted#part`, title: 'Fixture visit', visitedAt: at }] }));
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
    const denied = async () => 'denied' as const;
    const verified = async () => 'verified' as const;
    desktop.windowsResources.verifyWindowsUser = denied;
    assert.equal((await invoke({ type: 'history:import', source: 'json' })).ok, false);
    assert.equal(desktop.data.history.some((item) => item.visitedAt === at), false);
    assert.equal((await invoke({ type: 'history:export' })).ok, false);
    await assert.rejects(() => readFile(output), { code: 'ENOENT' });
    desktop.windowsResources.verifyWindowsUser = async () => 'unavailable';
    desktop.windowsResources.windowsLockVerificationAvailable = () => true;
    let lockRequests = 0;
    desktop.windowsResources.verifyWindowsUnlock = async () => { ++lockRequests; return 'verified'; };
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
    assert.equal((await invoke({ type: 'history:import', source: 'json' })).ok, false);
    assert.equal(lockRequests, 0);
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    await ok({ type: 'history:import', source: 'json' });
    assert.equal(lockRequests, 1);
    console.log('PASS unavailable Hello offered explicit lock consent and cancellation made no lock request');
    desktop.windowsResources.verifyWindowsUser = verified;
    await ok({ type: 'history:import', source: 'json' });
    assert.equal(desktop.data.history.find((item) => item.visitedAt === at)?.url, `${origin}/imported`);
    await ok({ type: 'history:export' });
    assert.ok(JSON.parse(await readFile(output, 'utf8')).visits.some((item: { visitedAt: number }) => item.visitedAt === at));
    console.log('PASS denied history transfer left disk and vault untouched, approved transfer redacted URLs');

    chosen = join(temporary, 'fixture-passwords.csv');
    output = join(temporary, 'fixture-passwords.safepass');
    await writeFile(chosen, 'url,username,password\r\nhttps://example.test/,fixture,synthetic-password-marker\r\n');
    desktop.windowsResources.verifyWindowsUser = denied;
    assert.equal((await invoke({ type: 'passwords:import', source: 'csv' })).ok, false);
    await assert.rejects(() => readFile(join(temporary, 'credentials.sqlite')), { code: 'ENOENT' });
    desktop.windowsResources.verifyWindowsUser = verified;
    await ok({ type: 'passwords:import', source: 'csv' });
    await ok({ type: 'passwords:export' });
    const cipher = await readFile(output);
    assert.equal(cipher.includes('synthetic-password-marker'), false);
    assert.equal((await readFile(join(temporary, 'credentials.sqlite'))).includes('synthetic-password-marker'), false);
    assert.equal((await desktop.passwords.readArchive(cipher)).length, 1);
    chosen = output;
    await ok({ type: 'passwords:import', source: 'protected' });
    assert.equal((await desktop.passwords.load('shared')).logins.length, 1);
    console.log('PASS consent boundary and actual Electron OS encryption for fixture passwords and protected archive');
    console.log(`Runtime Electron ${process.versions.electron}, Chromium ${process.versions.chrome}`);
  } finally {
    if (!window.win.isDestroyed()) window.win.close();
    desktop.close();
    for (const item of [server, other]) { item.closeAllConnections(); item.close(); }
  }
}

void run().then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
