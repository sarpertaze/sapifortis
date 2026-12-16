import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { app, BaseWindow, dialog, protocol, session, webContents } from 'electron';
import { createPlatform } from '../../src/main/platform';
import type { BrowserState } from '../../src/renderer/api';

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{ scheme: 'media-fixture', privileges: { standard: true, secure: true } }]);
  await app.whenReady();
  assert.ok(app.commandLine.hasSwitch('use-fake-device-for-media-stream'));
  const html = () => new Response('<!doctype html><title>Call fixture</title>', { headers: { 'Content-Type': 'text/html' } });
  session.defaultSession.protocol.handle('media-fixture', html);
  const origin = 'https://call.invalid';
  const platform = createPlatform({
    dataRoot: __dirname, hiddenTestWindow: true, preloadPath: join(__dirname, 'preload.cjs'),
    extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'), shellUrl: 'media-fixture://app/index.html',
    notify: () => {}, configureSession: partition => partition.protocol.handle('https', html),
  });
  try {
    const win = await platform.openWindow();
    const shell = webContents.getAllWebContents().find(platform.owns);
    assert.ok(shell);
    const call = (name: string, args?: unknown) => platform.handle(shell, 'browser.' + name, args);
    const state = () => call('state') as Promise<BrowserState>;
    await call('viewport', { x: 0, y: 90, width: 960, height: 520 });
    await call('navigate', { url: origin + '/' });
    const page = platform.context(shell).activeContents!;
    if (page.isLoadingMainFrame()) await once(page, 'did-finish-load');
    // The fixture is offscreen. Simulate only foreground window state and the user's permission decision.
    win.isVisible = () => true;
    win.isFocused = () => true;
    let prompts = 0;
    dialog.showMessageBox = async () => { prompts++; return { response: 1, checkboxChecked: false }; };
    const capture = () => page.executeJavaScript(`navigator.mediaDevices.getUserMedia({audio:true})
      .then(s => {window.stream=s;return s.getAudioTracks()[0].readyState},e => e.name)`, true);
    const id = (await state()).activeId;
    assert.equal(await capture(), 'live');
    assert.equal(prompts, 1);
    assert.deepEqual((await state()).tabs[0].access, ['microphone']);
    await page.executeJavaScript('window.stream.getTracks().forEach(t=>t.stop())');
    assert.equal(await capture(), 'live');
    assert.equal(prompts, 1);
    assert.equal(BaseWindow.getAllWindows().length, 1);
    await assert.rejects(call('security', { op: 'pauseMedia', origin: 'https://other.invalid', id }));
    assert.equal(await page.executeJavaScript('window.stream.active'), true);
    const reload = once(page, 'did-finish-load');
    await call('security', { op: 'pauseMedia', origin, id });
    await reload;
    assert.equal((await state()).activeId, id);
    assert.equal((await state()).tabs[0].mediaPaused, true);
    assert.deepEqual((await state()).tabs[0].access, []);
    assert.equal(await capture(), 'NotAllowedError');
    assert.equal(prompts, 1);
    await call('security', { op: 'resumeMedia', origin, id });
    assert.equal(await capture(), 'live');
    assert.equal(prompts, 2);
    assert.equal(BaseWindow.getAllWindows().length, 1);
    console.log('Synthetic audio passed: same-page reuse, no popup, stale origin rejected, pause/reload, same tab, resume.');
  } finally { platform.dispose(); }
}
void run().then(() => app.exit(0), (error: unknown) => { console.error(error); app.exit(1); });
