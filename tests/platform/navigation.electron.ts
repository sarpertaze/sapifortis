import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { appDialogs } from '../../src/main/platform/app-dialog';
import { app, protocol, session, webContents } from 'electron';
import { createPlatform } from '../../src/main/platform';
import type { RecoveryEntry } from '../../src/main/platform/recovery';
import { PlatformState } from '../../src/main/platform/state-db';
import type { BrowserState } from '../../src/renderer/api';

async function until(condition: () => boolean | Promise<boolean>, message: string) {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return;
    await wait(25);
  }
  assert.fail(message);
}

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{ scheme: 'nav-fixture', privileges: { standard: true, secure: true } }]);
  await app.whenReady();
  session.defaultSession.protocol.handle('nav-fixture', () => new Response('<!doctype html><title>Shell</title>',
    { headers: { 'Content-Type': 'text/html' } }));
  const server = createServer((request, response) => {
    if (request.url === '/site.svg') {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="red"/></svg>');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end('<!doctype html><title>Fixture</title><link rel="icon" href="/site.svg"><body style="height:3000px">' +
      '<a href="/draft">Edit</a><textarea></textarea><p>Sample text</p></body>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const site = 'http://127.0.0.1:' + address.port;
  const visits: string[] = [];
  const commands: unknown[] = [];
  const platform = createPlatform({
    dataRoot: __dirname, hiddenTestWindow: true, preloadPath: join(__dirname, 'preload.cjs'),
    extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'), shellUrl: 'nav-fixture://app/index.html',
    notify: (_sender, channel, payload) => { if (channel === 'browser.command') commands.push(payload); },
    onVisit: ({ url }) => { visits.push(url); },
  });
  try {
    const window = await platform.openWindow({ url: site + '/start' });
    const shell = webContents.getAllWebContents().find(platform.owns);
    assert.ok(shell);
    const call = (name: string, args?: unknown) => platform.handle(shell, 'browser.' + name, args);
    const state = () => call('state') as Promise<BrowserState>;
    const active = () => platform.context(shell).activeContents;
    const loaded = (path: string) => until(() => {
      const contents = active();
      return contents?.getURL() === site + path && !contents.isLoadingMainFrame();
    }, 'Expected loaded page ' + path);
    await call('viewport', { x: 0, y: 72, width: 960, height: 520 });
    await loaded('/start');
    await until(async () => (await state()).tabs[0].favicon?.startsWith('data:image/png;base64,') === true,
      'Declared SVG favicon must become a local PNG');
    const page = active()!;
    await page.executeJavaScript('document.querySelector("a").click()', true);
    await loaded('/draft');
    const original = await state();
    assert.ok(original.canBack);
    await page.executeJavaScript('const box = document.querySelector("textarea"); box.focus();' +
      'box.value="Bugünkü notlar"; box.setSelectionRange(3,7); window.scrollTo(0,140)');
    const checkDraft = async () => {
      assert.equal(active(), page);
      assert.equal((await state()).activeId, original.activeId);
      assert.ok((await state()).canBack);
      assert.deepEqual(await page.executeJavaScript('[box.value,box.selectionStart,box.selectionEnd,scrollY]'),
        ['Bugünkü notlar', 3, 7, 140]);
    };
    await call('home');
    assert.equal((await state()).url, '');
    assert.equal((await state()).tabs.length, 2);
    assert.ok((await state()).canBack);
    await call('home');
    assert.equal((await state()).tabs.length, 2);
    await call('back');
    await checkDraft();
    await call('workspaces.create', { label: 'Another space' });
    assert.equal(page.isDestroyed(), false);
    assert.equal(page.isAudioMuted(), true);
    assert.equal(page.isPainting(), false);
    await call('workspaces.switch', { id: 'science' });
    await call('workspaces.switch', { id: original.workspaceId });
    assert.equal(page.isAudioMuted(), false);
    await checkDraft();
    await call('back');
    await loaded('/start');
    await call('forward');
    await loaded('/draft');

    page.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] });
    await until(() => commands.length === 1, 'Ctrl+K dispatches a palette command');
    assert.deepEqual(commands.at(-1), { command: 'command-palette' });
    page.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control', 'shift'] });
    await until(() => commands.length === 2, 'Ctrl+Shift+A dispatches a tab search command');
    assert.deepEqual(commands.at(-1), { command: 'search-tabs' });
    page.sendInputEvent({ type: 'keyDown', keyCode: 'T', modifiers: ['control'] });
    await until(async () => (await state()).tabs.length === 2, 'Ctrl+T opens a tab');
    assert.deepEqual(commands.at(-1), { command: 'focus-address' });
    shell.sendInputEvent({ type: 'keyDown', keyCode: '1', modifiers: ['control'] });
    await until(() => active() === page, 'Ctrl+1 focuses first page');
    page.sendInputEvent({ type: 'keyDown', keyCode: '9', modifiers: ['control'] });
    await until(async () => !(await state()).url, 'Ctrl+9 focuses last page');
    const search = '/catalog?q=istanbul+vapur&id=23';
    const full = search + '&token=private-fixture&utm_source=ad#fin';
    await call('navigate', { url: site + full });
    await loaded(full);
    await until(() => visits.includes(site + search + '#fin'), 'Filtered visit includes search and anchor');
    const closedId = (await state()).activeId;
    const before = active()!;
    await before.executeJavaScript('window.addEventListener("beforeunload", event => {' +
      'event.preventDefault(); event.returnValue="unsaved"; });', true);
    const show = appDialogs.showMessageBox;
    let response = 0, prompts = 0;
    appDialogs.showMessageBox = async () => { prompts++; return { response, checkboxChecked: false }; };
    try {
      await call('close', { id: closedId });
      assert.equal(prompts, 1);
      assert.equal(active(), before);
      assert.equal((await state()).recentlyClosed?.length, 0);
      response = 1;
      await call('close', { id: closedId });
      assert.equal(prompts, 2);
    } finally { appDialogs.showMessageBox = show; }
    assert.equal((await state()).recentlyClosed?.[0]?.url, site + '/catalog');
    await call('workspaces.switch', { id: 'work' });
    await call('workspaces.switch', { id: original.workspaceId });
    page.sendInputEvent({ type: 'keyDown', keyCode: 'T', modifiers: ['control', 'shift'] });
    await loaded(search + '#fin');
    assert.equal((await state()).activeId, closedId);
    assert.ok(visits.every((url) => !url.includes('private-fixture')));
    const db = new PlatformState(__dirname);
    try {
      const stored = JSON.stringify(db.get('tabs:' + original.workspaceId));
      assert.doesNotMatch(stored, /istanbul|private-fixture|Bugünkü|#fin/u);
    } finally {
      db.close();
    }

    const list = () => call('recovery', { op: 'list' }) as Promise<RecoveryEntry[]>;
    assert.ok((await list()).some(row => row.kind === 'workspace'));
    await call('recovery', { op: 'save', name: 'Katalog' });
    const entry = (await list())[0];
    assert.equal(entry.kind, 'saved');
    assert.equal(entry.name, 'Katalog');
    assert.deepEqual(entry.tabs.map(tab => tab.url), [site + '/draft', site + '/catalog']);
    await call('recovery', { op: 'restore', id: entry.id, indices: [1], newWindow: true });
    const restoredShell = webContents.getAllWebContents().find(wc => wc !== shell && platform.owns(wc));
    assert.ok(restoredShell);
    const restored = await platform.handle(restoredShell, 'browser.state') as BrowserState;
    assert.deepEqual(restored.tabs.map(tab => tab.url), [site + '/catalog']);
    platform.context(restoredShell).window.close();
    await until(async () => (await list()).some(item => item.kind === 'window'), 'Closed window was recorded');
    await call('recovery', { op: 'remove', id: entry.id });
    await assert.rejects(call('recovery', { op: 'restore', id: entry.id, indices: [1] }));
    await call('window', { privateMode: true });
    const child = webContents.getAllWebContents().find((wc) => wc !== shell && platform.owns(wc));
    assert.ok(child);
    assert.equal(platform.context(child).localeProfileId, original.profileId);
    assert.equal(platform.context(child).session.isPersistent(), false);
    await assert.rejects(platform.handle(child, 'browser.recovery', { op: 'list' }));
    await assert.rejects(platform.handle(child, 'browser.workspaces.switch', { id: 'science' }));
    platform.context(child).window.close();
    await call('isolate');
    await assert.rejects(list());
    await call('navigate', { url: site + '/temporary' });
    const isolated = (await state()).activeId;
    await call('workspaces.switch', { id: 'work' });
    await call('workspaces.switch', { id: original.workspaceId });
    assert.ok(!(await state()).tabs.some(({ id }) => id === isolated));
    await call('workspaces.switch', { id: 'science' });
    await call('workspaces.create', { label: 'Separate profile', isolated: true });
    await assert.rejects(call('recovery', { op: 'list' }));
    await until(() => page.isDestroyed(), 'Cross-profile change releases previous pages');
    assert.equal(window.isVisible(), false);
    console.log('Passed hidden navigation, draft, shortcut, safe reopen and profile isolation checks.');
  } finally {
    platform.dispose();
    server.close();
  }
}

void run().then(() => app.exit(0), (error: unknown) => {
  console.error(error);
  app.exit(1);
});
