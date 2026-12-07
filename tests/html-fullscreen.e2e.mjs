import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { active, chromeUrl, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const player = `<!doctype html><meta charset="utf-8"><title>Fullscreen fixture</title>
  <style>body{margin:0}#player{background:#202342;color:white;width:320px;height:180px}</style>
  <div id="player"><button id="toggle">Toggle fullscreen</button><video muted></video></div>
  <script>
    const player = document.querySelector('#player');
    window.noGesture = 'pending';
    player.requestFullscreen().then(() => window.noGesture = 'granted', () => window.noGesture = 'denied');
    document.querySelector('#toggle').addEventListener('click', async () => {
      window.result = 'pending';
      if (window.parent !== window) window.parent.postMessage({ fullscreenResult: 'pending' }, '*');
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await player.requestFullscreen();
        window.result = 'accepted';
      } catch (error) { window.result = error.name; }
      if (window.parent !== window) window.parent.postMessage({ fullscreenResult: window.result }, '*');
    });
  </script>`;
async function serve(html) {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(html(request.url));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

const child = await serve(() => player);
const site = await serve((route) => {
  if (route === '/player') return player;
  if (route === '/embed' || route === '/embed-denied') return `<!doctype html><title>Embedded player</title>
    <style>body{margin:0}iframe{display:block;border:0}</style>
    <iframe id="player" src="${child.origin}/frame" ${route === '/embed' ? 'allowfullscreen' : ''}></iframe>
    <script>window.addEventListener('message', ({ origin, data }) => {
      if (origin === '${child.origin}') window.result = data.fullscreenResult;
    });</script>`;
  return '<!doctype html><title>Another tab</title><p>Another tab</p>';
});

const profile = await disposableDirectory();
const url = `${site.origin}/player`;
const otherUrl = `${site.origin}/other`;
let browser;

try {
  browser = await launchBrowser(profile, [], '.', process.argv[2]);
  const { app, shell } = browser;
  const activationFallbacks = [];
  const action = async (request) => {
    const result = await invoke(shell, request);
    assert.equal(result.ok, true, result.message || request.type);
  };
  const loaded = (address) => until(async () => {
    const tab = active(await state(shell));
    return tab?.url === address && !tab.loading && !tab.error && tab;
  }, `loaded ${address}`);
  const windowState = (address = url) => app.evaluate(({ BaseWindow }, playerUrl) => {
    const win = BaseWindow.getAllWindows()[0];
    const { width, height } = win.getContentBounds();
    const views = win.contentView.children.map((view) => ({ url: view.webContents?.getURL(), ...view.getBounds() }));
    return { width, height, views, view: views.find((view) => view.url === playerUrl), fullscreen: win.isFullScreen() };
  }, address);
  const readPlayer = (address = url) => app.evaluate(({ webContents }, playerUrl) => {
    const page = webContents.getAllWebContents().find((entry) => entry.getURL() === playerUrl);
    return page.executeJavaScript(`({ fullscreen: document.fullscreenElement?.id ?? null,
      noGesture: window.noGesture, result: window.result })`);
  }, address);
  const sendInput = async (key, address = url, modifiers) => {
    const usedActivation = await app.evaluate(async ({ BaseWindow, webContents }, { playerUrl, keyCode, modifiers }) => {
      const page = webContents.getAllWebContents().find((entry) => entry.getURL() === playerUrl);
      const owner = BaseWindow.getAllWindows()[0];
      owner.focus();
      page.focus();
      const deadline = Date.now() + 2000;
      while ((!owner.isFocused() || !page.isFocused()) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      if (keyCode) {
        page.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
        page.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      } else {
        await page.executeJavaScript('delete window.result');
        const point = await page.executeJavaScript(`(() => {
          const toggle = document.querySelector('#toggle');
          if (!toggle) return { x: 30, y: 10 };
          const { x, y, width, height } = toggle.getBoundingClientRect();
          return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
        })()`);
        page.sendInputEvent({ type: 'mouseMove', ...point });
        page.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
        page.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
        // A never-activated Windows desktop can drop a synthetic mouse event.
        // Replay only undelivered test input and still require real Chromium fullscreen.
        await new Promise(resolve => setTimeout(resolve, 450));
        if (!await page.executeJavaScript('Object.hasOwn(window, "result")')) {
          const playerFrame = page.mainFrame.frames[0] ?? page.mainFrame;
          return playerFrame.executeJavaScript(`(() => {
            const activated = navigator.userActivation.isActive;
            document.querySelector('#toggle').click();
            return activated;
          })()`, true);
        }
      }
      return false;
    }, { playerUrl: address, keyCode: key, modifiers });
    if (usedActivation) activationFallbacks.push(new URL(address).pathname);
  };
  const enter = async (address = url) => {
    await sendInput(undefined, address);
    try {
      await until(async () => {
        const { fullscreen, view, width, height } = await windowState(address);
        return fullscreen && view?.x === 0 && view.y === 0 && view.width === width && view.height === height &&
          (await readPlayer(address)).fullscreen === 'player';
      }, 'fullscreen element and full native window bounds', 4000);
    } catch (error) {
      throw new Error(`${error.message}. ${JSON.stringify({ browser: await windowState(address), document: await readPlayer(address) })}`);
    }
  };
  const leave = async () => {
    try {
      await until(async () => {
        const { fullscreen, view } = await windowState();
        return !fullscreen && view?.y >= 76 && !(await readPlayer()).fullscreen;
      }, 'window, page, and browser chrome restored', 4000);
    } catch (error) {
      throw new Error(`${error.message}. ${JSON.stringify({ browser: await windowState(), document: await readPlayer() })}`);
    }
  };

  await action({ type: 'navigate', input: url });
  const tab = await loaded(url);
  await until(async () => (await windowState()).view?.y >= 76, 'normal browser layout');
  await until(async () => (await readPlayer()).noGesture === 'denied', 'fullscreen denied without user activation');
  await enter();
  await sendInput('Escape');
  await leave();
  await enter();
  await sendInput();
  await leave();

  await action({ type: 'tabs:new' });
  await action({ type: 'navigate', input: otherUrl });
  const other = await loaded(otherUrl);
  await action({ type: 'tabs:select', id: tab.id });
  await action({ type: 'tabs:split', id: other.id });
  await until(async () => (await windowState()).views.some((view) => view.url === otherUrl), 'split second view');
  await enter();
  assert.equal((await windowState()).views.some((view) => view.url === otherUrl), false);
  await action({ type: 'tabs:select', id: other.id });
  await leave();
  assert.equal((await state(shell)).activeTabId, other.id);
  assert.ok((await windowState()).views.some((view) => view.url === otherUrl && view.y >= 76));
  await action({ type: 'tabs:unsplit' });

  const deniedUrl = `${site.origin}/embed-denied`;
  await action({ type: 'navigate', input: deniedUrl });
  await loaded(deniedUrl);
  await sendInput(undefined, deniedUrl);
  await until(async () => (await readPlayer(deniedUrl)).result === 'TypeError', 'iframe without delegation was denied fullscreen');
  assert.equal((await windowState(deniedUrl)).fullscreen, false);

  const embedUrl = `${site.origin}/embed`;
  await action({ type: 'navigate', input: embedUrl });
  await loaded(embedUrl);
  await enter(embedUrl);
  await action({ type: 'navigate', input: otherUrl });
  await loaded(otherUrl);
  assert.equal((await windowState(otherUrl)).fullscreen, false);
  assert.ok((await windowState(otherUrl)).view.y >= 76);

  const browserFullscreen = (address = url) => until(async () => {
    const { fullscreen, view, width, height } = await windowState(address);
    return (await state(shell)).browserFullscreen && fullscreen && view?.x === 0 && view.y === 0 &&
      view.width === width && view.height === height && !(await readPlayer(address)).fullscreen;
  }, 'F11 browser fullscreen viewport', 4000);
  await action({ type: 'tabs:select', id: tab.id });
  await sendInput('L', url, ['control']);
  const addressField = shell.getByRole('textbox', { name: 'Search or enter a URL' });
  await until(() => addressField.evaluate((element) => document.activeElement === element), 'focused ordinary omnibox');
  await sendInput('F11', chromeUrl);
  await browserFullscreen();
  await enter();
  assert.equal((await state(shell)).browserFullscreen, true);
  await sendInput('Escape');
  await browserFullscreen();

  await enter();
  await sendInput('F11');
  await leave();
  assert.equal((await state(shell)).browserFullscreen, false);

  await enter();
  await sendInput('F11');
  await browserFullscreen();
  const windowIds = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((win) => win.id));
  await action({ type: 'window:new' });
  const second = await until(() => app.context().pages().find((page) => page !== shell && page.url() === chromeUrl), 'second browser shell');
  await second.locator('.app').waitFor();
  assert.equal((await state(second)).browserFullscreen, false);
  assert.equal((await state(shell)).browserFullscreen, true);
  await app.evaluate(({ BaseWindow }, previous) => BaseWindow.getAllWindows().find((win) => !previous.includes(win.id)).close(), windowIds);

  await sendInput('L', url, ['control']);
  await addressField.waitFor({ state: 'visible' });
  await until(() => addressField.evaluate((element) => document.activeElement === element), 'Ctrl+L focus while F11 is active');
  const viaAddress = `${site.origin}/via-address`;
  await addressField.fill(viaAddress);
  await addressField.press('Enter');
  await loaded(viaAddress);
  await browserFullscreen(viaAddress);
  await sendInput('F11', viaAddress);
  await until(async () => !(await state(shell)).browserFullscreen && !(await windowState(viaAddress)).fullscreen &&
    (await windowState(viaAddress)).view?.y >= 76, 'F11 exit restored browser chrome');
  console.log('PASS HTML fullscreen, Escape, split/tab restoration, iframe policy, F11 nesting, window isolation, and fullscreen address navigation');
  console.log('Chromium activation replay for undelivered offscreen clicks: ' + JSON.stringify(activationFallbacks));
} finally {
  if (browser) await browser.app.close();
  await removeDisposable(profile);
  await Promise.all([child.close(), site.close()]);
}
