import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { _electron } from 'playwright';
import { active, chromeUrl, disposableDirectory, invoke, removeDisposable, state, until } from './browser-fixture.mjs';
import { connectCdp, evaluateCdp, launchPackagedFixture } from './packaged-fixture.mjs';

const args = process.argv.slice(2);
const expectSupported = args.includes('--expect-supported');
const packaged = args.includes('--packaged');
const electron = args.find(arg => arg.startsWith('--electron='))?.slice('--electron='.length);
const application = args.find(arg => arg.startsWith('--application='))?.slice('--application='.length) ?? '.';
assert.ok(!packaged || electron, '--packaged requires --electron=<unpacked Sapifortis executable>');
assert.ok(args.every(arg => arg === '--expect-supported' || arg === '--packaged' ||
  arg.startsWith('--electron=') || arg.startsWith('--application=')), 'Unexpected test option');

const openerHtml = `<!doctype html><meta charset="utf-8"><title>Document PiP opener</title>
<style>button{padding:8px}iframe{display:block;width:250px;height:100px;border:0}</style>
<button id="open">Open Document PiP</button><button id="replace">Open another Document PiP</button>
<button id="large">Oversized request</button><button id="invalid">Invalid dimensions</button>
<button id="popup">Ordinary blank popup</button>
<div id="panel"><button id="live-button">Change opener counter</button></div>
<iframe src="/frame" title="Same-origin nested frame"></iframe>
<script>
const results = window.results = {};
const panel = document.querySelector('#panel');
window.pipState = { count: 0, entries: 0, pagehides: 0, current: null, previous: null };
const pipAPI = window.documentPictureInPicture;
const report = error => ({ name: error.name, message: error.message });
function bind(id, callback) {
  document.getElementById(id).addEventListener('click', async () => {
    results[id] = 'pending';
    try { results[id] = await callback(); }
    catch (error) { results[id] = report(error); }
  });
}
window.addEventListener('message', event => {
  if (event.origin === location.origin && event.source === document.querySelector('iframe').contentWindow) results.frame = event.data;
});
document.querySelector('#live-button').addEventListener('click', () => { pipState.count++; });
if (pipAPI) {
  pipAPI.addEventListener('enter', event => {
    pipState.entries++;
    pipState.eventWindow = event.window;
  });
  pipAPI.requestWindow().then(() => results.noGesture = 'opened', error => results.noGesture = report(error));
}
async function open(options) {
  if (!pipAPI) return 'unavailable';
  const prior = pipState.current;
  const pip = await pipAPI.requestWindow(options);
  pipState.previous = prior;
  pipState.current = pip;
  pip.addEventListener('pagehide', () => {
    pipState.pagehides++;
    if (panel.ownerDocument === pip.document) document.body.append(panel);
  });
  pip.document.body.dataset.pipFixture = 'yes';
  // A page-provided title must not be able to impersonate the trusted origin label.
  pip.document.title = 'Untrusted document title';
  pip.document.body.append(panel);
  const fullscreen = pip.document.createElement('button');
  fullscreen.id = 'pip-fullscreen';
  fullscreen.textContent = 'Attempt fullscreen';
  fullscreen.onclick = async () => {
    try { await pip.document.documentElement.requestFullscreen(); results.fullscreen = 'opened'; }
    catch (error) { results.fullscreen = report(error); }
  };
  pip.document.body.append(fullscreen);
  const nested = pip.document.createElement('button');
  nested.id = 'pip-nested';
  nested.textContent = 'Attempt nested PiP';
  nested.addEventListener('click', pip.Function(
    "Promise.resolve().then(() => window.documentPictureInPicture.requestWindow()).then(" +
    "() => opener.results.nested = 'opened', " +
    "error => opener.results.nested = { name: error.name, message: error.message });"
  ));
  pip.document.body.append(nested);
  const close = pip.document.createElement('button');
  close.id = 'pip-close';
  close.textContent = 'Close Document PiP';
  close.onclick = () => pip.close();
  pip.document.body.append(close);
  return {
    hasDocument: pip.document.defaultView === pip,
    nativeProperty: pipAPI.window === pip,
    reusedNode: pip.document.querySelector('#panel') === panel,
    displayMode: pip.matchMedia('(display-mode: picture-in-picture)').matches,
    href: pip.location.href,
    baseUri: pip.document.baseURI,
    title: pip.document.title
  };
}
bind('open', () => open({ width: 380, height: 260 }));
bind('replace', () => open({ width: 400, height: 280, preferInitialWindowPlacement: true }));
bind('large', () => open({ width: 100000, height: 100000, preferInitialWindowPlacement: true }));
bind('invalid', () => open({ width: 380 }));
bind('popup', () => {
  pipState.ordinaryPopup = window.open('about:blank', '_blank', 'popup,width=380,height=260');
  return 'attempted';
});
</script>`;

const frameHtml = `<!doctype html><meta charset="utf-8"><title>Nested frame</title>
<button id="frame-open" style="padding:8px">Try inside a frame</button>
<script>
document.querySelector('#frame-open').addEventListener('click', async () => {
  let result = 'unavailable';
  if (window.documentPictureInPicture) {
    try { await window.documentPictureInPicture.requestWindow(); result = 'opened'; }
    catch (error) { result = { name: error.name, message: error.message }; }
  }
  parent.postMessage(result, location.origin);
});
</script>`;

const requests = [];
const server = createServer((request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  requests.push(pathname);
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  if (pathname === '/frame') return response.end(frameHtml);
  if (pathname === '/away' || pathname === '/child-nav') return response.end('<title>Navigation fixture</title>');
  response.setHeader('Set-Cookie', `pip_test=${pathname.slice(1)}; SameSite=Strict; Path=/`);
  return response.end(openerHtml);
});

const profile = packaged ? null : await disposableDirectory();
let app;
const checks = [];

async function checkPackaged(origin) {
  const address = origin + '/packaged';
  const browser = await launchPackagedFixture(electron, ['--open=' + address]);
  let opener;
  let child;
  try {
    const page = await until(() => browser.target(address), 'packaged opener CDP target');
    opener = connectCdp(page.webSocketDebuggerUrl, browser.port);
    const evaluate = expression => evaluateCdp(opener, expression);
    const activate = async (client, selector) => {
      const evaluation = await client.send('Runtime.evaluate', {
        expression: `(() => {
          const activated = navigator.userActivation.isActive;
          document.querySelector(${JSON.stringify(selector)}).click();
          return activated;
        })()`, returnByValue: true, userGesture: true
      });
      assert.ok(!evaluation.exceptionDetails, evaluation.result.description);
      assert.equal(evaluation.result.value, true, 'CDP did not grant Chromium transient activation');
    };
    await until(() => evaluate('Boolean(window.results)'), 'packaged opener script');
    assert.equal(await evaluate('isSecureContext'), true);
    assert.equal(await evaluate('Boolean(window.documentPictureInPicture)'), expectSupported);
    const visibleTab = await browser.evaluate("window.sapifortis.getState().then(state => state.tabs.find(tab => tab.id === state.activeTabId))");
    assert.equal(visibleTab.url, address);
    await opener.send('Page.bringToFront');
    await activate(opener, '#open');
    const result = await until(async () => {
      const value = await evaluate('results.open');
      return value !== undefined && value !== 'pending' && { value };
    }, 'packaged site Document PiP request');
    if (!expectSupported) {
      assert.equal(result.value, 'unavailable');
      assert.equal(await evaluate('document.pictureInPictureEnabled'), true);
      assert.equal(await browser.target('about:blank'), undefined);
      checks.push('packaged stock Document PiP absent, video PiP advertised');
    } else {
      assert.equal(result.value.hasDocument, true, JSON.stringify(result.value));
      assert.equal(result.value.nativeProperty, true);
      assert.equal(result.value.reusedNode, true);
      assert.equal(result.value.baseUri, address);
      await until(() => evaluate('pipState.eventWindow === pipState.current'), 'packaged native enter event');
      const childPage = await until(() => browser.target('about:blank'), 'packaged PiP CDP target');
      assert.notEqual(childPage.id, page.id);
      child = connectCdp(childPage.webSocketDebuggerUrl, browser.port);
      await until(() => evaluateCdp(child, "matchMedia('(display-mode: picture-in-picture)').matches"), 'packaged PiP display mode');
      assert.equal(await evaluateCdp(child, "document.body.dataset.pipFixture === 'yes' && typeof sapifortis === 'undefined' && typeof require === 'undefined'"), true);
      await activate(child, '#live-button');
      await until(() => evaluate('pipState.count === 1'), 'packaged moved DOM node mutates opener');
      await activate(child, '#pip-close');
      await until(() => evaluate('documentPictureInPicture.window === null && pipState.current.closed && pipState.pagehides === 1'), 'packaged PiP closed');
      await until(async () => !(await browser.target('about:blank')), 'packaged PiP target destroyed');
      assert.equal(await evaluate("Boolean(document.querySelector('#live-button'))"), true);
      checks.push('packaged Chromium transient activation through CDP, real Window and enter, live DOM interaction, no trusted bridge, child closure');
    }
    console.log(JSON.stringify({ runtime: browser.runtime, packaged: true, expectedSupport: expectSupported, checks }, null, 2));
  } finally {
    child?.close();
    opener?.close();
    await browser.close();
  }
}

async function checkDevelopment(origin) {
  const url = pathname => origin + pathname;
  app = await _electron.launch({
    ...(electron ? { executablePath: electron } : {}),
    args: [application],
    env: { ...process.env, SAPIFORTIS_TEST_PROFILE: profile },
    timeout: 20_000
  });
  const shell = await until(() => app.context().pages().find(page => page.url() === chromeUrl), 'trusted browser shell');
  await shell.locator('.app').waitFor();
  await shell.waitForFunction(async () => Boolean((await window.sapifortis?.getState()).tabs.length));

  const runtime = await app.evaluate(() => ({
    electron: process.versions.electron, chromium: process.versions.chrome,
    supportMarker: process.versions.sapifortisDocumentPiP ?? null
  }));
  assert.equal(runtime.supportMarker, expectSupported ? '1' : null);
  async function perform(action, target = shell) {
    const result = await invoke(target, action);
    assert.equal(result.ok, true, result.message || action.type);
  }
  async function navigate(pathname, target = shell) {
    await perform({ type: 'navigate', input: url(pathname) }, target);
    return until(async () => {
      const tab = active(await state(target));
      return tab?.url === url(pathname) && !tab.loading && !tab.error && tab;
    }, `loaded opener ${pathname}`);
  }
  const contentsFor = pathname => app.evaluate(({ webContents }, address) => {
    const contents = webContents.getAllWebContents().find(item => item.getURL() === address);
    return contents?.id;
  }, url(pathname));
  const evaluate = (id, code) => app.evaluate(({ webContents }, entry) =>
    webContents.fromId(entry.id)?.executeJavaScript(entry.code), { id, code });
  const click = (id, selector, frame = false) => app.evaluate(async ({ BaseWindow, webContents }, entry) => {
    const contents = webContents.fromId(entry.id);
    function hosts(view) {
      return view.webContents === contents || view.children?.some(hosts);
    }
    const host = BaseWindow.getAllWindows().find(window => window.webContents === contents || hosts(window.contentView));
    if (!host) throw new Error('Cannot find the owning native window');
    host.focus();
    contents.focus();
    const deadline = Date.now() + 2000;
    while ((!host.isFocused() || !contents.isFocused()) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    const point = await contents.executeJavaScript(`(() => {
      const frame = ${entry.frame ? "document.querySelector('iframe')" : 'null'};
      const element = (frame?.contentDocument ?? document).querySelector(${JSON.stringify(entry.selector)});
      const control = element.getBoundingClientRect();
      const container = frame?.getBoundingClientRect();
      return { x: Math.round((container?.x ?? 0) + control.x + control.width / 2),
        y: Math.round((container?.y ?? 0) + control.y + control.height / 2) };
    })()`);
    contents.sendInputEvent({ type: 'mouseMove', ...point });
    contents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    contents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
  }, { id, selector, frame });
  const result = (id, key) => until(async () => {
    const value = await evaluate(id, `results[${JSON.stringify(key)}]`);
    return value !== undefined && value !== 'pending' && { value };
  }, `site result ${key}`).then(entry => entry.value);
  const activate = (id, selector, frame = false) => app.evaluate(({ webContents }, entry) => webContents.fromId(entry.id).executeJavaScript(`(() => {
    const activated = navigator.userActivation.isActive;
    const target = ${entry.frame ? "document.querySelector('iframe').contentDocument" : 'document'};
    target.querySelector(${JSON.stringify(entry.selector)}).click();
    return activated;
  })()`, true), { id, selector, frame });
  const inputFallbacks = [];
  async function trigger(contentsId, selector, observerId, key, frame = false) {
    await click(contentsId, selector, frame);
    const observed = await until(async () => await evaluate(observerId, `Object.hasOwn(results, ${JSON.stringify(key)})`),
      'native pointer event delivered', 1200).catch(() => false);
    if (!observed) {
      inputFallbacks.push(key);
      assert.equal(await activate(contentsId, selector, frame), true, `No Chromium transient activation for ${key}`);
    }
    return result(observerId, key);
  }
  async function request(id, control) {
    await evaluate(id, `delete results[${JSON.stringify(control)}]`);
    return trigger(id, '#' + control, id, control);
  }

  const countWindows = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);
  const getHost = sourceId => app.evaluate(async ({ BaseWindow, webContents, screen }, id) => {
    const source = webContents.fromId(id);
    const discovered = new Set();
    function contentsFromView(view, result) {
      if (view.webContents) result.add(view.webContents);
      for (const child of view.children ?? []) contentsFromView(child, result);
    }
    for (const window of BaseWindow.getAllWindows()) {
      const contents = new Set(window.webContents ? [window.webContents] : []);
      contentsFromView(window.contentView, contents);
      for (const child of contents) {
        if (discovered.has(child.id) || child === source || !['about:blank', ''].includes(child.getURL())) continue;
        discovered.add(child.id);
        const page = await child.executeJavaScript(`document.body?.dataset.pipFixture === 'yes' && ({
          noBridge: typeof sapifortis === 'undefined' && typeof require === 'undefined' && typeof process === 'undefined',
          cookie: document.cookie
        })`).catch(() => null);
        if (!page) continue;
        const bounds = window.getBounds();
        return { windowId: window.id, contentsId: child.id, bounds, workArea: screen.getDisplayMatching(bounds).workArea,
          title: window.getTitle(), visible: window.isVisible(), alwaysOnTop: window.isAlwaysOnTop(),
          fullScreen: window.isFullScreen(), sameSession: child.session === source.session, ...page };
      }
    }
    return null;
  }, sourceId);

  async function checkHost(sourceId, currentUrl, output, expectedCookie) {
    assert.equal(output?.hasDocument, true, JSON.stringify(output));
    assert.equal(output.nativeProperty, true);
    assert.equal(output.reusedNode, true);
    assert.equal(output.displayMode, true);
    assert.equal(output.href, 'about:blank');
    assert.equal(output.baseUri, currentUrl);
    await until(() => evaluate(sourceId, 'pipState.entries > 0 && pipState.eventWindow === pipState.current'), 'native enter event');
    const host = await until(async () => {
      const candidate = await getHost(sourceId);
      return candidate?.visible && candidate;
    }, 'visible dedicated Document PiP window');
    assert.equal(host.alwaysOnTop, true);
    assert.equal(host.fullScreen, false);
    assert.equal(host.sameSession, true);
    assert.equal(host.noBridge, true);
    assert.equal(host.cookie, expectedCookie);
    assert.ok(host.title.includes(new URL(currentUrl).host), JSON.stringify(host));
    const { bounds, workArea } = host;
    assert.ok(bounds.width > 0 && bounds.height > 0);
    assert.ok(bounds.x >= workArea.x && bounds.y >= workArea.y &&
      bounds.x + bounds.width <= workArea.x + workArea.width &&
      bounds.y + bounds.height <= workArea.y + workArea.height, JSON.stringify(host));
    return host;
  }
  async function assertClosed(sourceId, host, windowCount) {
    await until(() => app.evaluate(({ BaseWindow, webContents }, { windowId, contentsId }) =>
      !BaseWindow.fromId(windowId) && !webContents.fromId(contentsId), host), 'native window and its WebContents destroyed');
    if (sourceId !== undefined) {
      await until(() => evaluate(sourceId, 'documentPictureInPicture.window === null && pipState.current.closed && pipState.pagehides > 0'),
        'closed Window reference and pagehide event');
    }
    await until(async () => await countWindows() === windowCount, 'native window count restored');
  }

  const regularWorkspace = (await state(shell)).workspaceId;
  const opener = await navigate('/regular');
  let sourceId = await contentsFor('/regular');
  const baseline = await countWindows();
  assert.equal(await evaluate(sourceId, 'isSecureContext'), true);
  assert.equal(await evaluate(sourceId, 'Boolean(window.documentPictureInPicture)'), expectSupported);
  const tabCount = (await state(shell)).tabs.length;
  assert.equal(await activate(sourceId, '#popup'), true, 'Chromium granted no transient activation to the popup regression');
  assert.equal(await result(sourceId, 'popup'), 'attempted');
  assert.equal(await countWindows(), baseline);
  assert.equal((await state(shell)).tabs.length, tabCount);
  const blankContents = await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter(contents =>
    ['', 'about:blank'].includes(contents.getURL())).map(contents => ({ id: contents.id, type: contents.getType() })));
  assert.deepEqual(blankContents, [], 'ordinary blank popup must not leave detached web contents');
  checks.push('secure loopback and ordinary blank popup blocked');

  if (expectSupported) {
    // The page captures the no-gesture result at startup, before fixture input.
    assert.equal((await result(sourceId, 'noGesture')).name, 'NotAllowedError');
    assert.equal((await request(sourceId, 'invalid')).name, 'RangeError');
    await until(() => evaluate(sourceId, "Boolean(document.querySelector('iframe')?.contentDocument?.querySelector('#frame-open'))"), 'same-origin iframe');
    assert.equal((await trigger(sourceId, '#frame-open', sourceId, 'frame', true)).name, 'NotAllowedError');
    assert.equal(await countWindows(), baseline);
    checks.push('transient activation, paired dimensions, top-level only');

    const host = await checkHost(sourceId, url('/regular'), await request(sourceId, 'open'), 'pip_test=regular');
    assert.equal(await countWindows(), baseline + 1);
    assert.equal(active(await state(shell)).id, opener.id);
    await click(host.contentsId, '#live-button');
    await until(() => evaluate(sourceId, 'pipState.count === 1'), 'live moved DOM node mutates opener');
    await evaluate(host.contentsId, 'try { moveTo(-5000, -5000); moveBy(30, 40); } catch {}');
    assert.deepEqual((await getHost(sourceId)).bounds, host.bounds);
    await click(host.contentsId, '#pip-fullscreen');
    assert.ok((await result(sourceId, 'fullscreen')).name);
    assert.equal((await getHost(sourceId)).fullScreen, false);
    assert.equal(await evaluate(host.contentsId, 'document.fullscreenElement === null'), true);
    await click(host.contentsId, '#pip-nested');
    assert.equal((await result(sourceId, 'nested')).name, 'NotAllowedError');
    assert.equal(await countWindows(), baseline + 1);
    const muted = id => app.evaluate(({ webContents }, contentsId) => webContents.fromId(contentsId).isAudioMuted(), id);
    await perform({ type: 'tabs:mute', id: opener.id, muted: true });
    assert.equal(await muted(sourceId), true);
    assert.equal(await muted(host.contentsId), true);
    await perform({ type: 'tabs:mute', id: opener.id, muted: false });
    assert.equal(await muted(sourceId), false);
    assert.equal(await muted(host.contentsId), false);
    checks.push('real Window, same-origin live DOM, native floating window, restricted positioning and fullscreen');

    const replacement = await checkHost(sourceId, url('/regular'), await request(sourceId, 'replace'), 'pip_test=regular');
    assert.notEqual(replacement.contentsId, host.contentsId);
    await until(() => evaluate(sourceId, 'pipState.previous.closed && pipState.entries === 2'), 'same-opener replacement');
    assert.equal(await countWindows(), baseline + 1);
    await click(replacement.contentsId, '#pip-close');
    await assertClosed(sourceId, replacement, baseline);
    assert.equal(await evaluate(sourceId, "Boolean(document.querySelector('#live-button'))"), true);
    checks.push('replacing PiP and closing from child');

    const oversized = await checkHost(sourceId, url('/regular'), await request(sourceId, 'large'), 'pip_test=regular');
    assert.ok(oversized.bounds.width < oversized.workArea.width && oversized.bounds.height < oversized.workArea.height,
      'Oversized requests cannot cover the display work area');
    await evaluate(sourceId, `pipState.current.location.href = ${JSON.stringify(url('/child-nav'))}; true`);
    await assertClosed(sourceId, oversized, baseline);
    assert.equal(requests.includes('/child-nav'), false);
    checks.push('oversized bounds, child navigation closes without loading target');

    const onNavigation = await checkHost(sourceId, url('/regular'), await request(sourceId, 'open'), 'pip_test=regular');
    await navigate('/away');
    await assertClosed(undefined, onNavigation, baseline);
    await navigate('/regular');
    sourceId = await contentsFor('/regular');
    const onTabClose = await checkHost(sourceId, url('/regular'), await request(sourceId, 'open'), 'pip_test=regular');
    await perform({ type: 'tabs:close', id: active(await state(shell)).id });
    await assertClosed(undefined, onTabClose, baseline);
    checks.push('opener navigation and opener tab closing destroy child');

    await navigate('/regular');
    const regularId = await contentsFor('/regular');
    await perform({ type: 'workspace:create', name: 'PiP isolated fixture', isolated: true });
    await navigate('/isolated');
    const isolatedId = await contentsFor('/isolated');
    const isolatedHost = await checkHost(isolatedId, url('/isolated'), await request(isolatedId, 'open'), 'pip_test=isolated');
    const sameSession = (left, right) => app.evaluate(({ webContents }, ids) =>
      webContents.fromId(ids[0]).session === webContents.fromId(ids[1]).session, [left, right]);
    assert.equal(await sameSession(regularId, isolatedHost.contentsId), false);
    await click(isolatedHost.contentsId, '#pip-close');
    await assertClosed(isolatedId, isolatedHost, baseline);
    await perform({ type: 'workspace:select', id: regularWorkspace });
    assert.equal(await evaluate(regularId, 'document.cookie'), 'pip_test=regular');

    await perform({ type: 'window:private' });
    const privateShell = await until(async () => {
      for (const page of app.context().pages()) {
        if (page !== shell && page.url() === chromeUrl && (await state(page).catch(() => null))?.private) return page;
      }
      return null;
    }, 'private opener window');
    await navigate('/private', privateShell);
    const privateId = await contentsFor('/private');
    const privateHost = await checkHost(privateId, url('/private'), await request(privateId, 'open'), 'pip_test=private');
    assert.equal(await sameSession(regularId, privateHost.contentsId), false);
    assert.equal(await sameSession(isolatedId, privateHost.contentsId), false);
    assert.equal(await evaluate(regularId, 'document.cookie'), 'pip_test=regular');
    await app.evaluate(({ BaseWindow, webContents }, id) => {
      const source = webContents.fromId(id);
      BaseWindow.getAllWindows().find(window => window.contentView.children.some(view => view.webContents === source)).close();
    }, privateId);
    await assertClosed(undefined, privateHost, baseline);
    checks.push('private and isolated sessions, private opener window close');
  } else {
    assert.equal(await request(sourceId, 'open'), 'unavailable');
    assert.equal(await evaluate(sourceId, 'document.pictureInPictureEnabled'), true);
    assert.equal(await countWindows(), baseline);
    checks.push('stock runtime with Document PiP absent and standard video PiP advertised');
  }

  console.log(JSON.stringify({ runtime, expectedSupport: expectSupported, inputFallbacks, checks }, null, 2));
}

try {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  await (packaged ? checkPackaged(origin) : checkDevelopment(origin));
} finally {
  if (app) await app.close();
  if (profile) await removeDisposable(profile);
  if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
