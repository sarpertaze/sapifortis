import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { app, protocol, session, webContents } from 'electron';
import { createPlatform } from '../../src/main/platform';
import type { RecoveryEntry } from '../../src/main/platform/recovery';
import type { BrowserState } from '../../src/renderer/api';

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{ scheme: 'nav-fixture', privileges: { standard: true, secure: true } }]);
  await app.whenReady();
  session.defaultSession.protocol.handle('nav-fixture', () => new Response('<!doctype html><title>Shell</title>',
    { headers: { 'Content-Type': 'text/html' } }));
  let requests = 0;
  const platform = createPlatform({
    dataRoot: __dirname, hiddenTestWindow: true, preloadPath: join(__dirname, 'preload.cjs'),
    extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'), shellUrl: 'nav-fixture://app/index.html',
    notify: () => {}, shouldBlockRequest: () => { requests++; return true; },
  });
  const window = await platform.openWindow();
  const shell = webContents.getAllWebContents().find(platform.owns);
  assert.ok(shell);
  const call = (name: string, args?: unknown) => platform.handle(shell, 'browser.' + name, args);
  const state = () => call('state') as Promise<BrowserState>;
  const list = () => call('recovery', { op: 'list' }) as Promise<RecoveryEntry[]>;
  const root = 'https://fixture.invalid/';
  if (process.argv.includes('interrupted')) {
    await call('open', { background: true, url: root + 'one?q=example#anchor' });
    await call('open', { background: true, url: root + 'two' });
    await call('open', { background: true, url: root + 'login/callback?token=ignored' });
    await call('recovery', { op: 'save', name: 'Araştırma' });
    await call('isolate');
    await call('navigate', { url: root + 'temporary' });
    await assert.rejects(list());
    // Simulate process interruption by omitting both clean shutdown callbacks.
    window.removeAllListeners('closed');
    return;
  }

  assert.ok(process.argv.includes('restart'));
  const initial = await state();
  assert.equal(initial.recoveryAvailable, true);
  assert.equal(initial.url, '');
  assert.equal(initial.tabs.length, 1);
  assert.equal(platform.context(shell).activeContents, undefined);
  assert.equal(requests, 0);
  const entries = await list();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, 'interrupted');
  assert.equal(entries[1].name, 'Araştırma');
  for (const entry of entries) assert.deepEqual(entry.tabs.map(page => page.url), [root + 'one', root + 'two']);
  await assert.rejects(call('recovery', { op: 'restore', id: entries[0].id, indices: [1, 3] }));
  assert.equal((await state()).recoveryAvailable, true);
  await call('recovery', { op: 'restore', id: entries[0].id, indices: [1] });
  const restored = await state();
  assert.equal(restored.recoveryAvailable, false);
  assert.deepEqual(restored.tabs.map(tab => tab.url), [root + 'two']);
  assert.equal((await list())[0].kind, 'session');
  platform.dispose();
  console.log('Passed interrupted exit, opt-in recovery and selected restore across two Electron processes.');
}

void run().then(() => app.exit(0), (failure: unknown) => {
  console.error(failure);
  app.exit(1);
});
