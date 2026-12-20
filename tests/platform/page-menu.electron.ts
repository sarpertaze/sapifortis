import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { app, Menu, protocol, session, webContents, type ContextMenuParams } from 'electron';
import { createPlatform } from '../../src/main/platform';
import { setDialogLocale } from '../../src/main/platform/dialog-copy';
import { contextMedia } from '../../src/main/platform/context-media';
import type { BrowserState } from '../../src/renderer/api';

async function until(condition: () => boolean, message: string) {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    await wait(25);
  }
  assert.fail(message);
}

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.enableSandbox();
  protocol.registerSchemesAsPrivileged([{ scheme: 'menu-fixture', privileges: { standard: true, secure: true } }]);
  await app.whenReady();
  session.defaultSession.protocol.handle(
    'menu-fixture',
    () => new Response('<!doctype html><title>Shell</title>', { headers: { 'Content-Type': 'text/html' } }),
  );
  // Two black 16x16 frames generated with ffmpeg's color filter (VP8, 2 fps).
  const webm = Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZU' +
      'rmtTrIHLTbuMU6uEElTDZ1OsggEY7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpSrXsYMPQkBNgIxM' +
      'YXZmNjIuMy4xMDBXQYxMYXZmNjIuMy4xMDAWVK5ryK4BAAAAAAAAP9eBAXPFiNGmcYa97rp6nIEAIrWcg3VuZIiBAIaFVl9WUDiD' +
      'gQEj44OEHc1lAOCQsIEQuoEQmoECVbCEVbmBARJUw2fXc3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2Mi4zLjEwMHNzsmPAi2PF' +
      'iNGmcYa97rp6Z8ihRaOHRU5DT0RFUkSHlExhdmM2Mi4xMS4xMDAgbGlidnB4H0O2db/ngQCjo4EAAIAQAgCdASoQABAAAEcIhYWI' +
      'hYSIAgIADA1gAP7/q1CAo5WBAfQAsQEABRCsABgAGFgv9AAIAAA=',
    'base64',
  );
  const server = createServer((request, response) => {
    if (request.url === '/video.webm') {
      response.writeHead(200, { 'Content-Type': 'video/webm', 'Content-Length': webm.length });
      response.end(webm);
      return;
    }
    if (request.url?.startsWith('/picture.svg')) {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      response.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
      );
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><style>*{margin:0;display:block}head{display:none}input,p{height:36px;width:180px}</style>
      <a href="/target"><img src="/picture.svg?size=large" alt="Sample"></a>
      <input type="password"><input type="text"><p>Sample selection</p>
      <canvas width="100" height="50"></canvas><video width="160" height="100"></video>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const site = 'http://127.0.0.1:' + address.port;
  const commands: unknown[] = [];
  const platform = createPlatform({
    dataRoot: __dirname,
    hiddenTestWindow: true,
    preloadPath: join(__dirname, 'preload.cjs'),
    extensionPreloadPath: resolve('src/preload/extension-context-menu.cjs'),
    shellUrl: 'menu-fixture://app/index.html',
    notify: (_sender, channel, payload) => {
      if (channel === 'browser.command') commands.push(payload);
    },
  });
  const popup = Menu.prototype.popup;
  try {
    const win = await platform.openWindow({ url: site + '/start' });
    const shell = webContents.getAllWebContents().find(platform.owns);
    assert.ok(shell);
    const call = (name: string, args?: unknown) => platform.handle(shell, 'browser.' + name, args);
    const state = () => call('state') as Promise<BrowserState>;
    await call('viewport', { x: 0, y: 72, width: 960, height: 520 });
    const page = platform.context(shell).activeContents!;
    await until(() => page.getURL() === site + '/start' && !page.isLoading(), 'fixture loaded');
    await page.executeJavaScript('document.images[0].decode()');
    let menu: Menu | undefined;
    let params: ContextMenuParams;
    Menu.prototype.popup = function () {
      menu = this;
    };
    page.on('context-menu', (_, p) => {
      params = p;
    });
    page.focus();
    await wait(200);
    async function rightClick(selector: string) {
      const [x, y] = await page.executeJavaScript(`(() => {
        const selector = ${JSON.stringify(selector)};
        const r = document.querySelector(selector).getBoundingClientRect();
        return [selector === 'body' ? 500 : r.left + 8, r.top + 12];
      })()`);
      menu = undefined;
      for (const type of ['mouseDown', 'mouseUp'] as const)
        page.sendInputEvent({
          type,
          x: Math.round(x * page.getZoomFactor()),
          y: Math.round(y * page.getZoomFactor()),
          button: 'right',
          clickCount: 1,
        });
      await until(() => !!menu, 'context menu for ' + selector);
      return menu as unknown as Menu;
    }
    function click(m: Menu, id: string) {
      const item = m.getMenuItemById(id);
      assert.ok(item?.enabled, id);
      item.click(item, win, {} as Electron.KeyboardEvent);
    }
    const labels = {
      'en-US': 'Copy image',
      tr: 'Görseli kopyala',
      sv: 'Kopiera bild',
      de: 'Bild kopieren',
      fr: 'Copier l’image',
      es: 'Copiar imagen',
      'pt-BR': 'Copiar imagem',
      ru: 'Копировать изображение',
      ar: 'نسخ الصورة',
      'zh-CN': '复制图片',
    };
    for (const [locale, label] of Object.entries(labels)) {
      setDialogLocale(win, locale);
      const image = await rightClick('img');
      assert.equal(image.getMenuItemById('image-copy')?.label, label);
      for (const key of [
        'image-save',
        'image-address',
        'image-alt',
        'image-info',
        'link-tab',
        'link-private',
        'link-window',
        'link-save',
        'link-clean',
        'local-ai',
        'inspect',
        'capture',
      ])
        assert.ok(image.getMenuItemById(key), key);
    }
    setDialogLocale(win, 'sv');
    const image = await rightClick('img');
    assert.equal(await contextMedia(page, params!, 'info'), '64 × 64 px');
    let download = '';
    page.downloadURL = (url) => {
      download = url;
    };
    click(image, 'image-save');
    assert.equal(download, site + '/picture.svg?size=large');
    const pageActions = await rightClick('body');
    assert.equal(pageActions.getMenuItemById('back')?.enabled, false);
    assert.ok(pageActions.getMenuItemById('print'));
    assert.equal(pageActions.getMenuItemById('zoom-in')?.label, 'Zooma in');
    click(pageActions, 'zoom-in');
    assert.equal((await state()).zoom, 110);
    click(await rightClick('body'), 'zoom-reset');
    assert.equal((await state()).zoom, 100);
    assert.equal(pageActions.getMenuItemById('image-copy'), null);
    const password = await rightClick('input[type=password]');
    assert.ok(password.getMenuItemById('paste'));
    assert.equal(password.getMenuItemById('copy')?.enabled, false);
    for (const key of ['search', 'translate', 'local-ai', 'capture', 'inspect'])
      assert.equal(password.getMenuItemById(key), null, key);
    const text = await rightClick('input[type=text]');
    for (const key of ['plain', 'undo', 'redo', 'delete', 'all']) assert.ok(text.getMenuItemById(key));
    await page.executeJavaScript("getSelection().selectAllChildren(document.querySelector('p'))");
    const selection = await rightClick('p');
    assert.ok(selection.getMenuItemById('search'));
    click(selection, 'translate');
    assert.deepEqual(commands.at(-1), {
      command: 'translate-selection',
      selection: 'Sample selection',
      profileId: (await state()).profileId,
      tabId: (await state()).activeId,
    });
    page.setZoomFactor(1.5);
    const canvas = await rightClick('canvas');
    assert.ok(canvas.getMenuItemById('image-png'));
    assert.match(await contextMedia(page, params!, 'png'), /^data:image\/png;base64,/);
    page.setZoomFactor(1);
    await page.executeJavaScript(`new Promise((resolve, reject) => {
      const video = document.querySelector('video');
      video.onloadeddata = () => resolve(true);
      video.onerror = () => reject(new Error(video.error.message));
      video.src = '/video.webm';
    })`);
    const video = await rightClick('video');
    click(video, 'speed-1.5');
    assert.equal(await page.executeJavaScript("document.querySelector('video').playbackRate"), 1.5);
    const linked = await rightClick('img');
    click(linked, 'link-split');
    const split = await state();
    assert.equal(split.tabs.length, 2);
    assert.equal(split.tabs[1].url, site + '/target');
    assert.equal(split.splitId, split.tabs[1].id);
    await page.loadURL(site + '/other');
    click(linked, 'image-tab');
    assert.equal((await state()).tabs.length, 2, 'stale menu ignored after navigation');
    assert.equal(win.isVisible(), false);
    console.log(
      'Passed hidden right-click checks for 10 languages, linked image, input, selection, canvas, video and split view.',
    );
  } finally {
    Menu.prototype.popup = popup;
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
