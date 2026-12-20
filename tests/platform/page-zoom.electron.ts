import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { app, protocol, session, webContents } from 'electron';
import { createPlatform } from '../../src/main/platform';
import { localScheme } from '../../src/main/platform/local-html';
import { PageZoom, zoomKey } from '../../src/main/platform/page-zoom';
import { PlatformState } from '../../src/main/platform/state-db';
import type { BrowserState } from '../../src/renderer/api';

async function run() {
  const phase = process.argv[2];
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged(
    ['zoom-fixture', localScheme].map((scheme) => ({
      scheme,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    })),
  );
  await app.whenReady();
  session.defaultSession.protocol.handle(
    'zoom-fixture',
    () => new Response('<!doctype html><title>Shell</title>', { headers: { 'Content-Type': 'text/html' } }),
  );
  const portFile = join(__dirname, 'port.txt');
  const file = join(__dirname, 'Sample #1.html');
  await writeFile(file, '<!doctype html><title>Local</title>');
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><title>Web</title>');
  });
  const port = phase === 'save' ? 0 : Number(await readFile(portFile, 'utf8'));
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await writeFile(portFile, String(address.port));
  const site = 'http://127.0.0.1:' + address.port;
  const profile = { profileId: 'one', privateMode: false };
  const firstProfile = zoomKey(profile, { url: site })!;
  const secondProfile = zoomKey({ ...profile, profileId: 'two' }, { url: site })!;
  assert.notEqual(firstProfile.legacy,secondProfile.legacy);
  assert.equal(firstProfile.id,secondProfile.id);
  const migration=new PlatformState(join(__dirname,'migration-'+phase));
  try {
    migration.set('page-zoom',[[firstProfile.legacy,125],[secondProfile.legacy,150]]);
    const levels=new PageZoom(migration);
    assert.deepEqual(levels.rows('one'),[]);
    assert.equal(levels.read(firstProfile,100),125);
    assert.deepEqual(migration.get('page-zoom'),[[secondProfile.legacy,150]]);
    levels.replace('two',[],levels.rows('one'));
    assert.equal(levels.read(secondProfile,100),125);
    assert.deepEqual(migration.get('page-zoom'),[]);
    levels.save(firstProfile,135);
    assert.equal(new PageZoom(migration).read(secondProfile,100),125);
    assert.throws(()=>levels.replace('one',[],[]),/changed/);
    assert.throws(()=>levels.replace('two',levels.rows('two'),[{id:firstProfile.id,value:{level:301}}]),/invalid/);
  } finally { migration.close(); }
  assert.equal(zoomKey({ ...profile, privateMode: true }, { url: site }), undefined);
  assert.equal(zoomKey(profile, { url: site, isolated: 'ephemeral' }), undefined);
  assert.notEqual(firstProfile.id, zoomKey(profile,{url:'https://example.org'})?.id);
  const platform = createPlatform({
    dataRoot: __dirname,
    hiddenTestWindow: true,
    preloadPath: join(__dirname, 'preload.cjs'),
    extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'),
    shellUrl: 'zoom-fixture://app/index.html',
    notify() {},
  });
  try {
    await platform.openWindow({ url: site + '/' + phase });
    const shell = webContents.getAllWebContents().find(platform.owns)!;
    const call = (name: string, args?: unknown) => platform.handle(shell, 'browser.' + name, args);
    const state = () => call('state') as Promise<BrowserState>;
    const change = (action: string) => call('tabAction', { action });
    async function verify(title: string, expected: number) {
      for (let i = 0; i < 200; ++i) {
        const page =
          title === 'Local'
            ? webContents.getAllWebContents().find((c) => c.getURL().startsWith(localScheme + '://'))
            : platform.context(shell).activeContents;
        if (page && !page.isLoading() && page.getTitle() === title) {
          assert.equal((await state()).zoom, expected, phase + ': ' + title);
          assert.equal(Math.round(page.getZoomFactor() * 100), expected);
          return;
        }
        await wait(20);
      }
      assert.fail('Expected ' + title);
    }
    await call('viewport', { x: 0, y: 72, width: 950, height: 510 });
    await verify('Web', phase === 'read' ? 120 : 100);
    if (phase === 'save') {
      await change('zoom-in');
      await change('zoom-in');
      await verify('Web', 120);
      const first = (await state()).activeId;
      await call('open', { url: site + '/new' });
      await verify('Web', 120);
      await change('zoom-out');
      await call('select', { id: first });
      await verify('Web', 110);
      await change('zoom-in');
    } else if (phase === 'read') await change('zoom-reset');
    await call('navigate', { url: pathToFileURL(file).href + '#' + phase });
    await verify('Local', phase === 'read' ? 90 : 100);
    if (phase === 'save') {
      await change('zoom-out');
      await verify('Local', 90);
    } else if (phase === 'read') await change('zoom-reset');
    console.log('PASS zoom, web and local HTML – ' + phase);
  } finally {
    platform.dispose();
    server.close();
  }
}
void run().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
