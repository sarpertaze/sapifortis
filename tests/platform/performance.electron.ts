import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app, BaseWindow, webContents, WebContentsView } from 'electron';
import { AutomaticTabPerformance, backgroundGraceMs, processMemory } from '../../src/main/platform/tab-performance';
import { PlatformState } from '../../src/main/platform/state-db';

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.enableSandbox();
  await app.whenReady();
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>Browser test</title><textarea>draft</textarea><script>' +
      'window.events=[]; for(const event of ["freeze","resume"])document.addEventListener(event,()=>events.push([event,Date.now(),document.visibilityState]))</script>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port;
  const window = new BaseWindow({show:false});
  const view = new WebContentsView({ webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } });
  window.contentView.addChildView(view);
  view.setBounds({ x:0, y:0, width:600, height:450 });
  const page = view.webContents;
  const tab = { id:'one', title:'Test', view, url, pinned:false, playing:false };
  const owner = { activeId:tab.id, tabs:[tab], privateMode:false, profileId:'test', closed:false, switching:false, parked:new Map() };
  const db = new PlatformState(__dirname);
  const performance = new AutomaticTabPerformance(db, () => [owner],
    () => processMemory(app.getAppMetrics(), webContents.getAllWebContents()));
  try {
    await page.loadURL(url);
    if (page.isLoadingMainFrame()) await once(page, 'did-stop-loading');
    performance.layout(owner);
    const row = async () => (await performance.report(owner, {})).tabs[0];
    assert.equal((await row()).state, 'active');
    assert.ok((await row()).workingSetKiB);
    owner.activeId = 'two';
    view.setVisible(false);
    page.stopPainting();
    assert.equal(view.getVisible(), false);
    assert.equal(page.getBackgroundThrottling(), true);
    tab.playing = true;
    const time = Date.now() + backgroundGraceMs + 100;
    await performance.tick(time);
    assert.equal((await row()).reason, 'media');
    tab.playing = false;
    await performance.report(owner, { keep:true, site:'127.0.0.1', id:tab.id });
    assert.equal((await row()).reason, 'kept');
    await performance.report(owner, { keep:false, site:'127.0.0.1' });
    await performance.tick(time + backgroundGraceMs + 100);
    const asleep = await row();
    console.log('Background renderer', asleep.state, asleep.reason, asleep.workingSetKiB, 'KiB');
    assert.equal(asleep.state, 'sleeping');
    assert.equal(asleep.reductionKiB, undefined);
    assert.ok(!page.debugger.isAttached());
    await wait(5500);
    await performance.tick(time + backgroundGraceMs + 6000);
    const measured = await row();
    assert.equal(typeof measured.reductionKiB, 'number');
    console.log('Observed working set decrease (KiB, signed)', measured.reductionKiB);
    owner.activeId = tab.id;
    performance.layout(owner);
    view.setVisible(true);
    page.startPainting();
    await wait(300);
    const events: [string, number, string][] = await page.executeJavaScript('window.events');
    console.log('Page events', events);
    assert.deepEqual(events.map(event => event[0]), ['freeze','resume']);
    assert.equal(events[0][2], 'hidden');
    assert.ok(events[1][1] - events[0][1] >= 5000, 'Tab stayed frozen after debugger detached');
    assert.equal(await page.executeJavaScript('document.querySelector("textarea").value'), 'draft');
    assert.equal((await row()).state, 'active');
    assert.equal((await row()).reductionKiB, undefined);
    assert.equal(window.isVisible(), false);
  } finally {
    performance.dispose();
    page.close();
    window.destroy();
    db.close();
    server.close();
  }
}
void run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
