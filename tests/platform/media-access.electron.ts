import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { app, BaseWindow, protocol, session, webContents } from 'electron';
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
    credentialPreloadPath: join(__dirname,'meeting.cjs'), extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'), shellUrl: 'media-fixture://app/index.html',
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
    let modal=false, prompts=0, questions=0, choice=0;
    win.isFocused = () => !modal;
    app.on('browser-window-created',(_event,child)=>{
      child.show=()=>{
        modal=true;
        child.isFocused=()=>true;
        child.once('closed',()=>{modal=false});
        assert.equal(child.webContents.getURL(),'https://picker.invalid/');
        void child.webContents.executeJavaScript("!!document.querySelector('input')").then(meeting=>{
          if(meeting)questions++;else prompts++;
          return child.webContents.executeJavaScript(`(()=>{
          const inputs=[...document.querySelectorAll('input')];
          if (!inputs.length) {document.querySelector('#allow').click();return false}
          if(!document.querySelector('#allow').disabled)throw Error('No preselection allowed');
          const keys=[[],['microphone','camera'],['microphone'],['speaker-selection'],['microphone','speaker-selection']][${choice}];
          inputs.filter(i=>keys.includes(i.value)).forEach(i=>i.click());
          document.querySelector(keys.length?'#allow':'#cancel').click();
          return true;
        })()`);
        }).catch(error=>{if (!child.isDestroyed()) throw error;});
      };
    });
    const capture = () => page.executeJavaScript(`navigator.mediaDevices.getUserMedia({audio:true})
      .then(s => {window.stream=s;return s.getAudioTracks()[0].readyState},e => e.name)`, true);
    const id = (await state()).activeId;
    assert.equal(await capture(), 'live');
    assert.equal(await page.executeJavaScript(`navigator.permissions.query({name:'microphone'}).then(p => p.state)`), 'granted');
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
    assert.equal(await page.executeJavaScript(`navigator.permissions.query({name:'microphone'}).then(p => p.state)`), 'denied');
    assert.equal(await capture(), 'NotAllowedError');
    assert.equal(prompts, 1);
    await call('security', { op: 'resumeMedia', origin, id });
    assert.equal(await capture(), 'live');
    assert.equal(prompts, 2);
    assert.equal(BaseWindow.getAllWindows().length, 1);
    console.log('Synthetic audio passed: same-page reuse, no popup, stale origin rejected, pause/reload, same tab, resume.');
    await call('navigate', { url: 'https://other.invalid/' });
    if (page.isLoadingMainFrame()) await once(page, 'did-finish-load');
    assert.deepEqual(await page.executeJavaScript(`Promise.all([{audio:true},{video:true}].map(c => navigator.mediaDevices.getUserMedia(c).then(s => {s.getTracks().forEach(t => t.stop());return 'live'}, e => e.name)))`), ['live', 'live']);
    assert.deepEqual(await page.executeJavaScript(`Promise.all(['microphone','camera'].map(name => navigator.permissions.query({name}).then(p => p.state)))`), ['granted', 'granted']);
    // The HTTPS handler above serves only the local fixture, including for meeting URLs.
    const permissions = () => page.executeJavaScript(`Promise.all(['microphone','camera'].map(name =>
      navigator.permissions.query({name}).then(p => p.state)))`);
    const combined = () => page.executeJavaScript(`navigator.mediaDevices.getUserMedia({audio:true,video:true})
      .then(s => {const tracks=s.getTracks().map(t=>t.kind+'-'+t.readyState).sort();s.getTracks().forEach(t=>t.stop());return tracks},e=>e.name)`, true);
    const visit = async (url: string) => {
      const finished = once(page, 'did-finish-load');
      await call('navigate', { url });
      await finished;
    };
    const meeting = 'https://meet.google.com';
    const previousPrompts = prompts;
    await visit(meeting + '/');
    assert.deepEqual(await permissions(), ['denied', 'denied']);
    await visit('https://meet.google.com.invalid/abc-defg-hij');
    assert.deepEqual(await permissions(), ['denied', 'denied']);
    assert.equal(questions, 0);
    await visit(meeting + '/abc-defg-hij');
    assert.deepEqual(await permissions(), ['denied', 'denied']);
    assert.equal(questions, 1);
    choice = 2;
    await visit(meeting + '/abc-defg-hik');
    assert.deepEqual(await permissions(), ['granted', 'denied']);
    assert.equal(questions, 2);
    choice = 1;
    await visit(meeting + '/abc-defg-hil');
    assert.deepEqual(await permissions(), ['granted', 'granted']);
    assert.deepEqual((await state()).tabs[0].access, []);
    assert.deepEqual(await combined(), ['audio-live', 'video-live']);
    assert.equal(prompts, previousPrompts);
    assert.equal(questions, 3);
    for (const key of ['camera','microphone']) {
      await call('security', { op:'rule', id, origin:meeting, key, value:'allow' });
    }
    const loaded = once(page, 'did-finish-load');
    page.reload();
    await loaded;
    assert.deepEqual(await permissions(), ['granted', 'granted']);
    assert.equal(questions, 3);
    await call('security', { op:'rule', id, origin:meeting, key:'camera', value:'block' });
    assert.deepEqual(await permissions(), ['granted', 'denied']);
    assert.equal(await combined(), 'NotAllowedError');
    assert.equal(questions, 3);
    assert.equal(prompts, previousPrompts);
    await call('security', { op:'rule', id, origin:meeting, key:'camera', value:'ask' });
    await call('security', { op:'rule', id, origin:meeting, key:'microphone', value:'ask' });
    for (choice of [3,4]) {
      await visit(meeting + (choice===3?'/abc-defg-him':'/abc-defg-hin'));
      assert.deepEqual(await permissions(), [choice===3?'denied':'granted','denied']);
      assert.equal(await page.executeJavaScript("navigator.permissions.query({name:'speaker-selection'}).then(p=>p.state)"),'granted');
    }
    console.log('Offline meeting checks passed: cancel, mic only, combined, saved access, blocked camera and origin isolation.');
  } finally { platform.dispose(); }
}
void run().then(() => app.exit(0), (error: unknown) => { console.error(error); app.exit(1); });
