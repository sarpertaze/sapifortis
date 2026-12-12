import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { app, dialog, Menu, protocol, session, webContents, WebContentsView } from 'electron';
import type { BaseWindow, Session, WebContents } from 'electron';
import { devicePage } from '../../src/main/platform/device-test';
import { createPlatform } from '../../src/main/platform';
import type { ExtensionCompatibilityReport } from '../../src/main/platform/extension-compatibility';
import { BrowserDataStore } from '../../src/main/services/data-store';
import { ExtensionLibrary } from '../../src/main/services/extension-library';
import { runAcrobatAcceptance } from './acrobat-platform-acceptance';
import { developerSigner, zipFixture } from './package-fixtures';
import { verifySidePanels } from './side-panel.electron';

type BrowserState = { url: string; activeId: string; error?: string; splitId?: string; vertical?: boolean; htmlFullscreen: boolean;
  pageVisible: boolean; chromeOverlay: boolean; tabs: { id: string; url: string; title: string; muted: boolean }[];
  findResult?: { matches: number } };
type ExtensionState = { id: string; token?: string; running?: boolean; mode?: string; loadable?: boolean; scopeExpansion?: string[];
  version?: string; packageHash?: string; publisher?: boolean; limitation?: string; compatibility?: ExtensionCompatibilityReport };

const root = resolve(process.env.SAPIFORTIS_TEST_PLATFORM_ROOT ?? '');
const phase = process.env.SAPIFORTIS_TEST_PLATFORM_PHASE;
const shellUrl = 'sapifortis-fixture://app/index.html';

process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

async function eventually<T>(read: () => Promise<T> | T, accept: (value: T) => boolean, label: string, attempts = 120) {
  let latest: T | undefined;
  for (let i = 0; i < attempts; i++) {
    latest = await read();
    if (accept(latest)) return latest;
    await wait(45);
  }
  assert.fail(`${label}; received ${JSON.stringify(latest)}`);
}

async function translateSelection(contents: WebContents, window: BaseWindow) {
  let menu: Menu | undefined;
  const popup = Menu.prototype.popup;
  Menu.prototype.popup = function () { menu = this; };
  try {
    const coordinates = await contents.executeJavaScript(`(() => {
      const node = document.querySelector('#translate-selection');
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const bounds = range.getBoundingClientRect();
      return { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) };
    })()`);
    contents.debugger.attach('1.3');
    const result = await eventually(async () => {
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed', button: 'right', clickCount: 1, ...coordinates,
      });
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased', button: 'right', clickCount: 1, ...coordinates,
      });
      await wait(45);
      return menu?.items.find((item) => /^Google Translate$/iu.test(item.label))?.submenu?.items.find((item) => item.enabled);
    }, Boolean, 'Google Translate registered a native context-menu item');
    result!.click({}, window, contents);
    return result!.label;
  } finally {
    Menu.prototype.popup = popup;
    if (!contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
  }
}

const storeFixtureHosts = new Set(['translate.google.com', 'translate.googleapis.com', 'translate-pa.googleapis.com',
  'www.gstatic.com', 'ssl.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com',
  'chatgpt.com', 'cdn.oaistatic.com', 'sv.wikipedia.org', 'en.wikipedia.org']);

function blockStoreFixtureRequest(details: Electron.OnBeforeRequestListenerDetails) {
  const url = new URL(details.url);
  return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) &&
    url.hostname !== '127.0.0.1' && !storeFixtureHosts.has(url.hostname);
}

async function run() {
  const site = new URL(process.env.SAPIFORTIS_TEST_PLATFORM_SITE ?? 'about:blank');
  const fixtureRoot = realpathSync.native(root);
  assert.equal(dirname(fixtureRoot), realpathSync.native(tmpdir()));
  assert.match(basename(fixtureRoot), /^sapifortis-platform-fixture-/u);
  assert.equal(site.hostname, '127.0.0.1');
  assert.ok(phase === 'install' || phase === 'restart' || phase === 'store');
  app.setPath('userData', fixtureRoot);
  app.setPath('sessionData', join(fixtureRoot, 'Chromium'));
  app.enableSandbox();
  if (phase==='install') app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  protocol.registerSchemesAsPrivileged([{ scheme: 'sapifortis-fixture', privileges: { standard: true, secure: true } }]);
  await app.whenReady();
  const lock = JSON.parse(await readFile(join(process.cwd(), 'engine-lock.json'), 'utf8'));
  assert.equal(process.versions.electron, lock.electron);
  assert.equal(process.versions.chrome, lock.chrome);
  assert.equal(process.versions.node, lock.node);
  session.defaultSession.protocol.handle('sapifortis-fixture', (request) => new Response(
    request.url === shellUrl ? '<!doctype html><title>Trusted fixture shell</title><p>Trusted shell</p>' : undefined,
    { status: request.url === shellUrl ? 200 : 404, headers: { 'Content-Type': 'text/html' } },
  ));

  const visits: { url: string; profileId: string }[] = [];
  const preloadPath = join(root, 'test-preload.cjs');
  const data = phase === 'store' ? new BrowserDataStore(root) : undefined;
  const library = data && new ExtensionLibrary(data);
  const fixtureBookmark = data?.addBookmark('default', { url: new URL('/one', site).href, title: 'Extension fixture bookmark' });
  const hiddenTestWindow = process.env.SAPIFORTIS_TEST_PLATFORM_VISIBLE !== 'true';
  const platform = createPlatform({ dataRoot: root, preloadPath, extensionPreloadPath: join(root, 'extension-context-menu.cjs'), shellUrl, hiddenTestWindow,
    shouldBlockRequest: phase === 'store' ? blockStoreFixtureRequest : ({ url }) => url.startsWith('https://chromewebstore.google.com/'),
    extensionLibrary: (owner, method, args) => library?.handle(owner, method, args),
    notify: () => {}, onVisit: (visit) => { visits.push(visit); data?.recordVisit(visit); } });
  try {
    let window = await platform.openWindow(phase !== 'restart' ? { url: new URL('/one', site).href } : undefined);
    const firstShell = webContents.getAllWebContents().find((contents) => platform.owns(contents));
    assert.ok(firstShell);
    let shell = firstShell;
    if (phase === 'restart') {
      const { startupProfile, startupWorkspace } = JSON.parse(await readFile(join(root, 'expected.json'), 'utf8'));
      assert.equal(platform.context(firstShell).profileId, startupProfile);
      assert.equal((await platform.handle(firstShell, 'browser.state') as { workspaceId: string }).workspaceId, startupWorkspace);
      await platform.handle(firstShell, 'browser.profiles.open', { id: 'default' });
      const defaultShell = webContents.getAllWebContents().find(contents => platform.owns(contents) &&
        platform.context(contents).profileId === 'default');
      assert.ok(defaultShell);
      window.close();
      shell = defaultShell;
      window = platform.context(shell).window;
    }
    const call = (action: string, payload: Record<string, unknown> = {}) => platform.handle(shell, action, payload);
    const state = () => call('browser.state') as Promise<BrowserState>;
    const extensions = () => call('extensions.list') as Promise<ExtensionState[]>;
    const viewport = { x: 0, y: 100, width: 950, height: 500 };
    await call('browser.viewport', viewport);
    const page = () => platform.context(shell).activeContents;
    const waitForPage = (title: string) => eventually(() => page()?.getTitle(), (value) => value === title, title);
    const content = (source: string) => page()!.executeJavaScript(source);
    const row = async (id: string) => (await extensions()).find((entry) => entry.id === id);
    const mark = () => content('document.body.dataset.sapifortisMarker ?? "absent"') as Promise<string>;

    if (phase === 'store') {
      const localChat = process.env.SAPIFORTIS_TEST_CHATGPT_CRX;
      if (localChat) {
        const id = 'hehggadaopoacecdllhhajmbjkdcmajg';
        const picker = dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [resolve(localChat)] });
        const candidate = await call('extensions.install', { source: 'store-crx',
          url: `https://chromewebstore.google.com/detail/chatgpt/${id}` }).finally(() => { dialog.showOpenDialog = picker; }) as ExtensionState;
        assert.equal(candidate.publisher, true);
        assert.equal(candidate.id, id);
        const confirm = dialog.showMessageBox;
        dialog.showMessageBox = async (_window: BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => ({
          response: options?.title === 'Extension permissions' && options.detail?.includes('ID ' + id) ? 1 : 0,
          checkboxChecked: false,
        });
        try {
          await call('extensions.permission', { id, mode: 'all-sites', token: candidate.token });
        } finally { dialog.showMessageBox = confirm; }
        const panel = () => window.contentView.children.find((view): view is WebContentsView =>
          view instanceof WebContentsView && view.getVisible() &&
          view.webContents.getURL() === `chrome-extension://${id}/codex-work-sidepanel.html`);
        const original = (await state()).activeId;
        for (const step of ['home', 'home-reopen', 'web', 'reopen']) {
          if (step === 'home') await call('browser.open');
          if (step === 'web') await call('browser.select', { id: original });
          const before = await state();
          await call('browser.viewport', { ...viewport, width: 0, height: 0 });
          await Promise.all([call('extensions.open', { id, surface: 'sidebar' }),
            wait(100).then(() => call('browser.viewport', viewport))]);
          const visible = await eventually(panel, Boolean, step);
          assert.equal((await state()).activeId, before.activeId);
          assert.equal((await state()).url, before.url);
          await call('extensions.open', { id, surface: 'sidebar' });
          assert.equal(panel(), visible);
          if (step === 'home') {
            assert.equal(before.url, '');
            await eventually(() => visible!.webContents.mainFrame.framesInSubtree.some(frame =>
              !frame.isDestroyed() && frame.url.startsWith('https://chatgpt.com/') &&
              new URL(frame.url).pathname === '/auth/login'), Boolean, 'ChatGPT sign-in frame', 400);
            console.log('ChatGPT sign-in reached on new tab');
          }
          console.log(JSON.stringify({ step, version: candidate.version, visible: !!visible }));
          await call('extensions.closeSidePanel');
          await eventually(() => !panel(), Boolean, 'closed');
          if (step === 'home-reopen') {
            await call('browser.navigate', { url: new URL('/two', site).href });
            await waitForPage('Fixture two');
          }
        }
        await call('browser.isolate');
        await assert.rejects(call('extensions.open', { id, surface: 'sidebar' }), /regular web tab/);
        assert.equal(panel(), undefined);
        return;
      }
      let debuggerConsent = 1;
      dialog.showMessageBox = async (_window: BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => ({
        response: options?.title === 'Extension debugger' ? debuggerConsent : 1, checkboxChecked: false,
      });
      const targets = [
        ['wikipedia-wikimedia-moder', 'kdcepakhbaeiaddbkcefkmfiafnbeafj'],
        ['google-translate', 'aapbdbdomjkkjkaonfhkkikfgjllcleb'],
        ['chatgpt', 'hehggadaopoacecdllhhajmbjkdcmajg'],
        ['adobe-acrobat-pdf-edit-co', 'efaidnbmnnnibpcajpcglclefindmkaj'],
      ];
      const evidence: unknown[] = [];
      const failedTasks: string[] = [];
      for (const [slug, id] of targets) {
        if (process.env.SAPIFORTIS_TEST_ADOBE_ONLY === '1' && !slug.startsWith('adobe-')) continue;
        const listing = slug.startsWith('adobe-') ? 'adobe-acrobat-verktyg-f%C3%B6r' : slug;
        const url = `https://chromewebstore.google.com/detail/${listing}/${id}`;
        const wiki = 'https://en.wikipedia.org/wiki/List_of_sovereign_states';
        const wikiStyle = (): Promise<{ radius: string; token: string } | undefined> => content(`(() => {
          const table = document.querySelector('table.wikitable');
          if (!table?.getClientRects().length || table.rows.length < 100) return;
          return { radius: getComputedStyle(table).borderTopLeftRadius,
            token: getComputedStyle(document.documentElement).getPropertyValue('--bw-radius-md').trim() };
        })()`);
        const readWiki = async () => {
          await call('browser.navigate', { url: wiki });
          return eventually(wikiStyle, value => Boolean(value), 'visible Wikipedia table', 300);
        };
        const baseline = slug.startsWith('wikipedia-') ? await readWiki() : undefined;
        if (baseline) {
          await call('browser.navigate', { url: new URL('/one', site).href });
          await waitForPage('Fixture one');
        }
        const selection = await call('extensions.install', { source: 'store', url }) as ExtensionState;
        assert.equal(selection.id, id);
        assert.equal(selection.publisher, true);
        assert.match(selection.packageHash ?? '', /^[a-f\d]{64}$/u);
        assert.equal(selection.loadable, true);
        assert.equal(Boolean(platform.context(shell).session.extensions.getExtension(id)), false);
        await call('extensions.permission', { id, mode: 'all-sites', token: selection.token });
        const partition: Session = platform.context(shell).session;
        assert.equal(partition.extensions.getExtension(id)?.version, selection.version);
        assert.equal((await row(id))?.running, true);
        const originalTab = (await state()).activeId;
        let task: unknown = { status: 'installed', namedTask: 'not tested' };
        try {
          if (baseline) {
            await readWiki();
            const styled = await eventually(wikiStyle, value => value?.token === '10px' && value.radius === value.token,
              'Wikimedia style applied');
            assert.ok(styled);
            assert.notEqual(baseline.radius, styled.radius);
            task = { baseline, styled, passed: true };
            await call('browser.navigate', { url: new URL('/one', site).href });
            await waitForPage('Fixture one');
          } else if (slug === 'google-translate') {
            await call('extensions.open', { id, surface: 'popup' });
            await eventually(() => page()?.getURL(), (url) => !!url?.startsWith(`chrome-extension://${id}/`), 'Official Google popup');
            const tabsId = await content('chrome.tabs.getCurrent().then(tab => tab?.id)');
            assert.equal(tabsId, page()?.id);
            await content('chrome.storage.local.set({ gtxTargetLang: "tr" })');
            await call('browser.close', { id: (await state()).activeId });
            await call('browser.select', { id: originalTab });
            await waitForPage('Fixture one');
            const menuLabel = await translateSelection(page()!, window);
            const opened = await eventually(async () => (await state()).tabs.find((tab) => tab.url.startsWith('https://translate.google.com/')),
              Boolean, 'Google Translate opened its real translation site via the menu');
            const translationUrl = new URL(opened!.url);
            const turkish = translationUrl.hash.startsWith('#auto/tr/') || translationUrl.searchParams.get('tl') === 'tr';
            assert.equal(turkish, true, 'The publisher extension selected Turkish');
            assert.match(decodeURIComponent(translationUrl.href), /Hello[ +]world/u);
            const deadline = Date.now() + 16000;
            let translation: string | undefined;
            while (!translation && Date.now() < deadline) {
              try {
                translation = await content(`(() => {
                  if (location.hostname !== 'translate.google.com') return;
                  const visible = element => element.getClientRects().length > 0;
                  const source = [...document.querySelectorAll('textarea, [contenteditable="true"]')].some(element =>
                    visible(element) && (element.value ?? element.innerText ?? '').trim() === 'Hello world');
                  if (!source) return;
                  return [...document.querySelectorAll('[aria-live], [data-result-index], [jsname="W297wb"]')]
                    .filter(visible).map(element => (element.innerText ?? element.textContent ?? '').trim())
                    .find(output => /^(?:merhaba|selam)\\s+dünya[.!]?$/iu.test(output));
                })()`);
              } catch { /* The translator may still be loading. */ }
              if (!translation) await wait(300);
            }
            task = { menuLabel, tabsGetCurrent: tabsId, turkish, translation, rendered: Boolean(translation), passed: Boolean(translation) };
          } else if (slug === 'chatgpt') {
            const wiki = 'https://sv.wikipedia.org/wiki/Portal:Huvudsida';
            const panelUrl = `chrome-extension://${id}/codex-work-sidepanel.html`;
            const visiblePanel = () => window.contentView.children.find((view): view is WebContentsView =>
              view instanceof WebContentsView && view.getVisible() && view.webContents.getURL() === panelUrl);
            await call('browser.navigate', { url: wiki });
            await eventually(() => page()?.getTitle(), (title) => Boolean(title?.includes('Wikipedia')), 'Swedish Wikipedia');
            await call('extensions.open', { id, surface: 'sidebar' });
            const wikiPanel = await eventually(visiblePanel, Boolean, 'ChatGPT opened via the normal Extensions Manager action');
            const login = await eventually(() => wikiPanel!.webContents.mainFrame.framesInSubtree
              .some((frame) => !frame.isDestroyed() && frame.url.startsWith('https://chatgpt.com/') &&
                new URL(frame.url).pathname === '/auth/login'), Boolean, 'Publisher iframe reaches ChatGPT sign-in', 400);
            assert.equal(login, true);
            task = { panelOpened: true, authenticatedTask: 'not tested', anonymousLogin: '/auth/login', wiki };
            await call('extensions.closeSidePanel');
            await eventually(() => !visiblePanel(), Boolean, 'Browser-side close hides ChatGPT');
            await call('extensions.open', { id, surface: 'sidebar' });
            const panel = await eventually(visiblePanel, Boolean, 'Publisher panel reopens after the browser-side close');
            task = { ...task as Record<string, unknown>, panelReopened: true };
            const title = await panel!.webContents.executeJavaScript('document.title');
            const api = await panel!.webContents.executeJavaScript('typeof chrome.sidePanel?.open');
            assert.equal(title, 'ChatGPT');
            assert.equal(api, 'function');
            assert.match(page()?.getTitle() ?? '', /Wikipedia/u);
            task = { ...task as Record<string, unknown>, title, panelUrl: panel!.webContents.getURL(), api, activePage: page()?.getTitle(),
              panelOpened: true, accountTask: 'not verified in credential-free fixture' };
            const extensionCall = (source: string) => panel!.webContents.executeJavaScript(source);
            const selectable = await extensionCall(
              `chrome.tabs.query({ active: true, currentWindow: true, windowId: ${window.id} })`) as
              { id: number; url: string; title: string; windowId: number }[];
            assert.deepEqual(selectable.map(({ id, url, windowId }) => ({ id, url, windowId })),
              [{ id: page()?.id, url: wiki, windowId: window.id }]);
            assert.match(selectable[0].title, /Wikipedia/u);
            task = { ...task as Record<string, unknown>, selectableWikipediaTab: true };
            const libraryResult = await extensionCall(`(async () => {
              const history = await chrome.history.search({ text: 'Fixture one', startTime: 0 });
              const tree = await chrome.bookmarks.getTree();
              const [bookmark] = await chrome.bookmarks.get(${JSON.stringify(fixtureBookmark?.id)});
              return { foundHistory: history.some(item => item.url === ${JSON.stringify(new URL('/one', site).href)}),
                foundTree: tree.some(root => root.children.some(node => node.id === bookmark.id)),
                bookmark: bookmark.title };
            })()`);
            assert.equal(libraryResult.foundHistory, true);
            assert.equal(libraryResult.foundTree, true);
            assert.equal(libraryResult.bookmark, 'Extension fixture bookmark');
            const target = await extensionCall('chrome.debugger.getTargets().then(list => list.find(item => item.type === "page"))');
            assert.equal(target?.tabId, page()?.id);
            const targetData = JSON.stringify({ tabId: target.tabId });
            debuggerConsent = 0;
            assert.match(await extensionCall(`chrome.debugger.attach(${targetData}, '1.3').then(() => '', error => error.message)`),
              /not authorized/u);
            debuggerConsent = 1;
            const debuggerResult = await extensionCall(`(async () => {
              const target = ${targetData};
              await chrome.debugger.attach(target, '1.3');
              const tree = await chrome.debugger.sendCommand(target, 'Accessibility.getFullAXTree', {});
              const snapshot = await chrome.debugger.sendCommand(target, 'DOMSnapshot.captureSnapshot', { computedStyles: [] });
              const rejectsMutation = await chrome.debugger.sendCommand(target, 'Page.navigate', {}).then(() => false, () => true);
              self.fixtureDebugDetach = false;
              chrome.debugger.onDetach.addListener(() => { self.fixtureDebugDetach = true; });
              return { accessibility: tree.nodes.some(node => typeof node.name?.value === 'string' && node.name.value.includes('Wikipedia')),
                snapshot: snapshot.strings.some(value => value.includes('Wikipedia')), rejectsMutation };
            })()`);
            assert.deepEqual(debuggerResult, { accessibility: true, snapshot: true, rejectsMutation: true });
            await call('browser.navigate', { url: new URL('/two', site).href });
            await waitForPage('Fixture two');
            assert.equal(page()?.debugger.isAttached(), false);
            if (!panel!.webContents.isDestroyed()) {
              await eventually(() => extensionCall('self.fixtureDebugDetach').catch(() => panel!.webContents.isDestroyed()),
                Boolean, 'Navigation revokes the extension debugger');
            }
            task = { ...task as Record<string, unknown>, libraryResult, debuggerResult, detachedOnNavigation: true, passed: true };
            await call('extensions.closeSidePanel');
          } else if (slug === 'adobe-acrobat-pdf-edit-co') {
            const pdf = await runAcrobatAcceptance({
              session: partition, activeContents: page, navigate: (url) => call('browser.navigate', { url }),
              pdfUrl: new URL('/fixture.pdf', site).href, linkUrl: new URL('/open-linked', site).href, expectedId: id,
            });
            task = pdf;
            await call('extensions.open', { id, surface: 'options' });
            await eventually(() => page()?.getURL(), value => value === `chrome-extension://${id}/browser/js/options.html`, 'Acrobat settings');
            const settings = await eventually(() => content(`document.body?.innerText.trim().slice(0,160)`), Boolean, 'Acrobat settings text');
            assert.ok(typeof settings === 'string' && /Acrobat/i.test(settings));
            task = { ...pdf, settings };
            await call('browser.close', { id: (await state()).activeId });
          }
        } catch (error) {
          task = { ...task as Record<string, unknown>, passed: false, error: error instanceof Error ? error.message : String(error) };
        }
        await call('extensions.permission', { id, mode: 'off' });
        assert.equal((await row(id))?.running, false);
        if ((task as { passed?: boolean }).passed !== true) failedTasks.push(id);
        evidence.push({ id, version: selection.version, sha256: selection.packageHash, publisher: selection.publisher,
          activation: 'verified publisher identity', task });
        console.log(JSON.stringify({ phase: 'store-extension', result: evidence.at(-1) }));
      }
      console.log(JSON.stringify({ phase, electron: process.versions.electron, chrome: process.versions.chrome, evidence, failedTasks }));
      assert.deepEqual(failedTasks, [], 'Publisher tasks that did not pass');
      return;
    }

    if (phase === 'restart') {
      const { disabled, enabled } = JSON.parse(await readFile(join(root, 'expected.json'), 'utf8'));
      assert.equal((await row(disabled))?.mode, 'off');
      assert.equal((await row(disabled))?.running, false);
      assert.equal((await row(enabled))?.mode, 'all-sites');
      assert.equal((await row(enabled))?.running, true);
      assert.ok((await state()).tabs.some((tab) => tab.url.includes('/two')));
      await call('browser.navigate', { url: new URL('/one', site).href });
      await waitForPage('Fixture one');
      assert.equal(await eventually(mark, (marker) => marker === 'zip-enabled', 'enabled extension injects after restart'), 'zip-enabled');
      assert.equal(await content('document.body.dataset.oldMarker ?? "absent"'), 'absent');
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
      await call('extensions.remove', { id: disabled });
      assert.equal(await row(disabled), undefined);
      console.log(JSON.stringify({ phase, versions: process.versions,
        checks: ['selected startup profile and workspace survive restart', 'disabled extension stays off', 'enabled extension injects', 'tabs restore', 'disable row removal'] }));
      return;
    }

    assert.equal(await shell.executeJavaScript('window.sapifortisFixture'), 'trusted-preload');
    await waitForPage('Fixture one');
    const initialTab = (await state()).activeId;
    const testSession = session.fromPartition('device-test-only');
    const deviceURL = 'https://devices.sapifortis.invalid/';
    assert.ok(app.commandLine.hasSwitch('use-fake-device-for-media-stream'));
    testSession.protocol.handle('https', req=>new Response(req.url===deviceURL ? devicePage : '',{headers:{'Content-Type':'text/html; charset=utf-8'}}));
    const testView = new WebContentsView({webPreferences:{session:testSession,offscreen:true,sandbox:true,contextIsolation:true}});
    const device = testView.webContents;
    const signals:string[][]=[];
    testSession.setPermissionCheckHandler(()=>false);
    testSession.setPermissionRequestHandler((wc,key,reply,details)=>{
      const media = 'mediaTypes' in details ? details.mediaTypes ?? [] : [];
      if (key==='media') signals.push(media);
      reply(wc===device && key==='media' && details.isMainFrame && wc.getURL()===deviceURL && media.length===1);
    });
    try {
      await device.loadURL(deviceURL);
      for(const kind of ['audio','video']) {
        await device.executeJavaScript("document.getElementById("+JSON.stringify(kind)+").click()",true);
        await eventually(()=>device.executeJavaScript("stream?.active || statusLine.textContent"),v=>v===true,'fake '+kind+' capture');
        assert.deepEqual(signals.at(-1),[kind]);
        assert.equal(await device.executeJavaScript("(()=>{const tracks=stream.getTracks();stop();return tracks.every(track=>track.readyState==='ended')})()"),true);
      }
    } finally {
      device.close({waitForBeforeUnload:false});
      testSession.protocol.unhandle('https');
    }
    const primary = page()!;
    const dnsSetting = async (value:string) => {
      const report=await call('browser.security',{op:'dns',value}) as {dns:string};
      assert.equal(report.dns,value);
    };
    await dnsSetting('quad9');
    await dnsSetting('system');
    await dnsSetting('automatic');
    const scope = {id:initialTab,origin:new URL(site).origin};
    const embedded = site.origin.replace('127.0.0.1','localhost');
    await call('browser.security',{...scope,op:'rule',key:'cookies',value:'block'});
    await primary.executeJavaScript("fetch("+JSON.stringify(embedded+'/cookie-check')+",{mode:'no-cors',credentials:'include'}).then(()=>true)");
    const privacy=await call('browser.security',{op:'read'}) as {embedded:string[]};
    assert.ok(privacy.embedded.includes(embedded));
    assert.equal((await primary.session.cookies.get({name:'embedded'})).length,0);
    await call('browser.security',{...scope,op:'cookiePass',embedded});
    await primary.executeJavaScript("fetch("+JSON.stringify(embedded+'/cookie-check')+",{mode:'no-cors',credentials:'include'}).then(()=>true)");
    assert.equal((await primary.session.cookies.get({name:'embedded'})).length,1);
    await call('browser.security',{...scope,op:'reset',site:scope.origin});
    const previousVisits = visits.length;
    await primary.executeJavaScript("localStorage.setItem('check','normal'); document.cookie='check=normal; Path=/'");
    for (let index=0; index<2; index++) {
      await call('browser.isolate');
      const id=(await state()).activeId;
      await call('browser.navigate',{url:site.origin+'/separate'});
      const isolated=await eventually(()=>webContents.getAllWebContents().find(w=>!w.isDestroyed() && w.getURL()===site.origin+'/separate' && !w.isLoading() && w.getTitle()==='Fixture one'),
        value=>!!value,'isolated contents');
      assert.ok(isolated && !isolated.session.isPersistent());
      assert.notEqual(isolated.session,primary.session);
      assert.equal(page(),undefined,'No autofill access to isolated pages');
      assert.deepEqual(await isolated.executeJavaScript("[localStorage.getItem('check'),document.cookie]"),[null,'']);
      await isolated.executeJavaScript("localStorage.setItem('check','private'); document.cookie='check=private; Path=/'");
      await call('browser.close',{id});
      await eventually(()=>isolated.isDestroyed(),Boolean,'isolated contents released');
    }
    assert.equal(visits.length,previousVisits);
    assert.deepEqual(await primary.executeJavaScript("[localStorage.getItem('check'),document.cookie]"),['normal','check=normal']);
    const listingUrl = 'https://chromewebstore.google.com/detail/google-translate/aapbdbdomjkkjkaonfhkkikfgjllcleb';
    const listingTab = await call('extensions.store', { url: listingUrl }) as { id: string; capability: string };
    const listingState = await state();
    assert.equal(listingTab.capability, 'listing-only');
    assert.notEqual(listingTab.id, initialTab);
    assert.equal(listingState.activeId, listingTab.id);
    assert.equal(listingState.url, listingUrl);
    assert.equal(page()?.session, platform.context(shell).session);
    assert.deepEqual(await extensions(), []);
    await call('browser.close', { id: listingTab.id });
    assert.equal((await state()).activeId, initialTab);
    await waitForPage('Fixture one');
    assert.equal(await content('typeof window.sapifortisFixture + " " + typeof require'), 'undefined undefined');
    assert.equal(platform.owns(page()!), false);
    await assert.rejects(() => platform.handle(page()!, 'browser.state'), /owning shell/u);
    const website = page()!;
    const websiteId = (await state()).activeId;
    const childView = (contentsId: number) => window.contentView.children.find(
      (view) => view instanceof WebContentsView && view.webContents.id === contentsId,
    );
    const shellView = childView(shell.id);
    const websiteView = childView(website.id);
    assert.ok(shellView && websiteView);
    const websiteBounds = websiteView.getBounds();
    assert.ok(websiteBounds.width > 0 && websiteBounds.height > 0);
    assert.equal(window.contentView.children[0], shellView);
    assert.equal((await state()).pageVisible, true);
    assert.equal((await state()).chromeOverlay, false);
    await assert.rejects(() => platform.handle(website, 'browser.viewport', { ...viewport, overlay: true }), /owning shell/u);
    await call('browser.viewport', { ...viewport, overlay: true });
    assert.equal(window.contentView.children.at(-1), shellView);
    assert.deepEqual(websiteView.getBounds(), websiteBounds);
    assert.equal(websiteView.getVisible(), true);
    assert.equal((await state()).pageVisible, true);
    assert.equal((await state()).chromeOverlay, true);
    await assert.rejects(() => call('browser.viewport', { ...viewport, overlay: 'true' }), /Invalid chrome overlay/u);
    assert.equal((await state()).chromeOverlay, true);
    if (hiddenTestWindow) {
      const completed = await website.executeJavaScript(`Promise.race([
        document.querySelector('article').requestFullscreen().then(() => document.fullscreenElement?.tagName),
        new Promise(resolve => setTimeout(() => resolve('timed out'), 1500)),
      ])`, true);
      assert.equal(completed, 'ARTICLE');
      assert.equal((await state()).htmlFullscreen, true);
      assert.equal((await state()).chromeOverlay, false);
      assert.equal(window.contentView.children[0], shellView);
      assert.equal(websiteView.getVisible(), true);
      assert.equal(window.isVisible(), false);
      assert.equal(window.isFullScreen(), false);
      await content('document.exitFullscreen()');
      await eventually(state, (value) => !value.htmlFullscreen, 'HTML fullscreen exits');
      assert.equal((await state()).chromeOverlay, true);
      assert.equal(window.contentView.children.at(-1), shellView);
    }
    await call('browser.viewport', viewport);
    assert.equal(window.contentView.children[0], shellView);
    assert.deepEqual(websiteView.getBounds(), websiteBounds);
    assert.equal(websiteView.getVisible(), true);
    assert.equal((await state()).pageVisible, true);
    assert.equal((await state()).chromeOverlay, false);
    const openWebsiteTools = website.openDevTools;
    const openShellTools = shell.openDevTools;
    const toolCalls: { contentsId: number; mode?: string }[] = [];
    const handledShortcuts: string[] = [];
    assert.equal(window.isMenuBarVisible(), false);
    website.openDevTools = (options) => { toolCalls.push({ contentsId: website.id, mode: options?.mode }); };
    shell.openDevTools = (options) => { toolCalls.push({ contentsId: shell.id, mode: options?.mode }); };
    try {
      await call('browser.tabAction', { id: websiteId, action: 'devtools' });
      website.emit('before-input-event', { preventDefault: () => handledShortcuts.push('F12') },
        { type: 'keyDown', key: 'F12', control: false, alt: false, shift: false, meta: false, isAutoRepeat: false });
      shell.emit('before-input-event', { preventDefault: () => handledShortcuts.push('Ctrl+Shift+I') },
        { type: 'keyDown', key: 'I', control: true, alt: false, shift: true, meta: false, isAutoRepeat: false });
      const home = await call('browser.open') as BrowserState;
      await call('browser.tabAction', { id: home.activeId, action: 'devtools' });
      await call('browser.tabAction', { id: websiteId, action: 'devtools' });
      await call('browser.close', { id: home.activeId });
      assert.deepEqual(handledShortcuts, ['F12', 'Ctrl+Shift+I']);
      assert.equal(toolCalls.length, 3);
      assert.ok(toolCalls.every((target) => target.contentsId === website.id && target.mode === 'detach'));
    } finally {
      website.openDevTools = openWebsiteTools;
      shell.openDevTools = openShellTools;
    }
    const devToolsDispatch = { calls: toolCalls, handledShortcuts,
      websiteContentsId: website.id, shellContentsId: shell.id, menuBarVisible: window.isMenuBarVisible() };
    assert.equal(await content('document.querySelector("article p").textContent'), 'Recognizable text for Reader and Find.');
    const article = await call('browser.reader') as { html: string; text: string };
    assert.match(article.html, /Recognizable text/u);
    assert.doesNotMatch(article.text, /private form value/u);
    await call('browser.find', { text: 'Recognizable' });
    await eventually(state, (value) => value.findResult?.matches === 1, 'Chromium find result');
    await call('browser.navigate', { url: new URL('/two', site).href });
    await waitForPage('Fixture two');
    await call('browser.back');
    await waitForPage('Fixture one');
    await call('browser.forward');
    await waitForPage('Fixture two');
    const initialId = (await state()).activeId;
    const second = await call('browser.open', { url: new URL('/one', site).href, background: true }) as BrowserState;
    const splitId = second.tabs.find((entry) => entry.id !== initialId)!.id;
    await call('browser.tabAction', { id: splitId, action: 'group', group: 'Fixture group' });
    await call('browser.tabAction', { action: 'vertical' });
    await call('browser.viewport', { ...viewport, overlay: true });
    await call('browser.tabAction', { id: splitId, action: 'split' });
    assert.equal(window.contentView.children.length, 3);
    assert.equal(window.contentView.children.at(-1), shellView);
    assert.equal((await state()).pageVisible, true);
    await call('browser.viewport', { ...viewport, overlay: false });
    assert.equal((await state()).splitId, splitId);
    assert.equal((await state()).vertical, true);
    await call('browser.tabAction', { id: initialId, action: 'mute' });
    assert.equal(page()?.isAudioMuted(), true);

    let selection = '';
    let response = 1;
    // Replace only the fixture's picker/confirmation. The production code still loads Electron extensions.
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selection], bookmarks: [] });
    dialog.showMessageBox = async () => ({ response, checkboxChecked: false });
    const base = { manifest_version: 3, name: 'Sapifortis Fixture Marker', version: '1.0.0',
      permissions: ['storage', 'tabs', 'contextMenus', 'sidePanel', 'nativeMessaging'], host_permissions: ['http://127.0.0.1/*'],
      commands: { 'fixture-command': { description: 'Record a user-selected extension command' } },
      background: { service_worker: 'worker.js' }, action: { default_popup: 'popup.html' },
      side_panel: { default_path: 'popup.html' },
      content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['marker.js'], css: ['marker.css'] }] };
    const signer = developerSigner();
    const folder = join(root, 'extension-fixture');
    const files = (manifest: Record<string, unknown>, marker: string): [string, Buffer][] => [
      ['manifest.json', Buffer.from(JSON.stringify(manifest))],
      ['marker.js', Buffer.from(marker === 'zip-enabled'
        ? `document.body.dataset.sapifortisMarker = ${JSON.stringify(marker)};`
        : `document.body.dataset.oldMarker = ${JSON.stringify(marker)};`)],
      ['marker.css', Buffer.from('body { --sapifortis-fixture-style: active; }')],
      ['worker.js', Buffer.from(`
        const activity = { navigation: [], downloads: [], excluded: [], commands: [] };
        chrome.webNavigation?.onCommitted.addListener((details) => activity.navigation.push(details), {
          url: [{ hostEquals: '127.0.0.1' }],
        });
        chrome.webNavigation?.onCommitted.addListener((details) => activity.excluded.push(details), {
          url: [{ hostEquals: 'different.test' }],
        });
        chrome.downloads?.onCreated.addListener((event) => activity.downloads.push(event));
        chrome.downloads?.onChanged.addListener((event) => activity.downloads.push(event));
        chrome.commands.onCommand.addListener((name, tab) => activity.commands.push({ name, tabId: tab.id }));
        chrome.runtime.onMessage.addListener((message, _sender, reply) => reply(message === 'browser-events' ? activity : 'fixture-worker-replied'));
      `)],
      ['popup.html', Buffer.from('<!doctype html><title>Extension action fixture</title><p>Authorized extension action.</p>')],
    ];
    await mkdir(folder, { recursive: true });
    for (const [name, bytes] of files({ ...base, permissions: [...base.permissions, 'webNavigation', 'downloads'], key: signer.key }, 'folder-enabled')) {
      await writeFile(join(folder, name), bytes);
    }
    selection = folder;
    const candidate = await call('extensions.install', { source: 'folder' }) as ExtensionState;
    assert.equal(candidate.loadable, true);
    assert.ok(candidate.compatibility);
    assert.equal(candidate.compatibility.target.chromium, process.versions.chrome);
    assert.ok(candidate.compatibility.permissions.requiredHosts.includes('http://127.0.0.1/*'));
    assert.ok(candidate.compatibility.requirements.some(({ id, status }) => id === 'contextMenus' && status === 'adapter-partial'));
    assert.ok(candidate.compatibility.requirements.some(({ id, evidence }) => id === 'runtime.onMessage' && evidence === 'source'));
    await call('extensions.permission', { id: candidate.id, mode: 'all-sites', token: candidate.token });
    assert.equal((await row(candidate.id))?.running, true);
    assert.deepEqual((await row(candidate.id))?.compatibility, candidate.compatibility);
    await call('browser.reload');
    await eventually(() => content('document.body?.dataset.oldMarker'), (marker) => marker === 'folder-enabled', 'Folder extension content script');
    assert.equal(await content('getComputedStyle(document.body).getPropertyValue("--sapifortis-fixture-style").trim()'), 'active');
    const downloadSource = page();
    assert.ok(downloadSource);
    await assert.rejects(call('extensions.command', { id: candidate.id, name: 'undeclared' }), /available extension command/);
    await call('extensions.command', { id: candidate.id, name: 'fixture-command' });
    const fixtureSession = platform.context(shell).session;
    await call('extensions.open', { id: candidate.id, surface: 'popup' });
    await waitForPage('Extension action fixture');
    const worker = await content('chrome.runtime.sendMessage("fixture-ping")');
    assert.equal(worker, 'fixture-worker-replied');
    const currentWindow = await content('chrome.windows.getCurrent()') as { id: number };
    assert.equal(currentWindow.id, window.id);
    const visibleWindows = await content('chrome.windows.getAll({ windowTypes: ["normal"] })') as { id: number }[];
    assert.ok(visibleWindows.some(({ id }) => id === window.id));
    const ownedTab = { id: downloadSource.id, windowId: window.id, url: downloadSource.getURL(), title: downloadSource.getTitle() };
    const tabFields = '({ id, windowId, url, title }) => ({ id, windowId, url, title })';
    const getTab = await content(`chrome.tabs.get(${downloadSource.id}).then(${tabFields})`);
    assert.deepEqual(getTab, ownedTab);
    const byWindow = await content(`chrome.tabs.query({windowId:-2,url:"http://127.0.0.1/*",title:"Fixture *"}).then(tabs=>tabs.map(${tabFields}))`) as
      (typeof ownedTab)[];
    assert.ok(byWindow.length >= 2 && byWindow.every(({ windowId }) => windowId === window.id));
    assert.deepEqual(byWindow.find(({ id }) => id === ownedTab.id), ownedTab);
    const populated = await content(`chrome.windows.getAll({populate:true,windowTypes:["normal"]}).then(rows=>rows.flatMap(row=>row.tabs.map(${tabFields})))`);
    assert.ok(populated.some((tab: typeof ownedTab) => tab.id === ownedTab.id && tab.url === ownedTab.url && tab.windowId === window.id));
    const eventUrl = new URL('/one?extension-event=1', site).href;
    await downloadSource.loadURL(eventUrl);
    const frame = await content(`chrome.webNavigation.getFrame({tabId: ${downloadSource.id}, frameId: 0})`) as { documentId: string; url: string };
    assert.equal(frame.url, eventUrl);
    fixtureSession.once('will-download', (_event, item) => item.setSavePath(join(root, 'compat-fixture.txt')));
    downloadSource.downloadURL(new URL('/fixture-download?private-parameter=1', site).href);
    type Activity = {
      navigation: { tabId: number; documentId: string; url: string }[];
      downloads: { id: number; url?: string; filename?: string; state: string | { current: string } }[];
      excluded: unknown[];
      commands: { name: string; tabId: number }[];
    };
    const activity = await eventually(() => content('chrome.runtime.sendMessage("browser-events")') as Promise<Activity>,
      (value) => value?.navigation.some(({ url, documentId }) => url === eventUrl && documentId === frame.documentId) &&
        value.downloads.some(({ state }) => typeof state === 'object' && state.current === 'complete'), 'Extension navigation and download events');
    assert.equal(activity.excluded.length, 0);
    assert.deepEqual(activity.commands, [{ name: 'fixture-command', tabId: downloadSource.id }]);
    const created = activity.downloads.find(({ state }) => state === 'in_progress');
    assert.equal(created?.url, new URL('/fixture-download', site).href);
    assert.equal(created?.filename, 'fixture.txt');
    assert.ok(activity.downloads.some(({ id, state }) => id === created?.id && typeof state === 'object' && state.current === 'complete'));
    const apiProbe = await content(`({ contextMenusCreate: typeof chrome.contextMenus?.create,
      sidePanelOpen: typeof chrome.sidePanel?.open, tabsGetCurrent: typeof chrome.tabs?.getCurrent,
      connectNative: typeof chrome.runtime?.connectNative, storageLocal: typeof chrome.storage?.local?.get,
      runtimeSendMessage: typeof chrome.runtime?.sendMessage })`);
    assert.equal(apiProbe.storageLocal, 'function');
    assert.equal(apiProbe.contextMenusCreate, 'function');
    assert.equal(apiProbe.sidePanelOpen, 'function');
    assert.equal(apiProbe.tabsGetCurrent, 'function');
    assert.equal(await content('chrome.tabs.getCurrent().then(tab => tab?.id)'), page()?.id);
    await content('chrome.contextMenus.create({ id: "fixture-menu", title: "Fixture menu" })');
    await content('chrome.contextMenus.update("fixture-menu", { title: "Updated fixture menu" })');
    await content('chrome.contextMenus.remove("fixture-menu")');
    await content('chrome.contextMenus.removeAll()');
    const actionId = (await state()).activeId;
    await call('browser.close', { id: actionId });
    await call('browser.select', { id: initialId });
    assert.equal(await content('typeof globalThis.__sapifortisExtensionCompat'), 'undefined');
    await call('extensions.open', { id: candidate.id, surface: 'sidebar' });
    assert.ok(window.contentView.children.some((view) => view instanceof WebContentsView &&
      view.webContents !== page() && view.getVisible() && view.getBounds().x > 0));
    await call('extensions.closeSidePanel');
    await verifySidePanels(root);

    const update = { ...base, key: signer.key, version: '2.0.0', host_permissions: ['http://127.0.0.1/*', 'https://example.com/*'] };
    selection = join(root, 'developer.crx');
    await writeFile(selection, signer.package(zipFixture(files(update, 'crx-enabled'))));
    let signed = await call('extensions.install', { source: 'crx' }) as ExtensionState;
    assert.equal(signed.id, candidate.id);
    assert.ok(signed.scopeExpansion?.some((item) => item.includes('example.com')));
    assert.ok(signed.compatibility?.permissions.requiredHosts.includes('https://example.com/*'));
    response = 0;
    await call('extensions.permission', { id: signed.id, mode: 'all-sites', token: signed.token });
    assert.equal((await row(candidate.id))?.running, true);
    assert.equal(platform.context(shell).session.extensions.getExtension(candidate.id)?.version, '1.0.0');
    response = 1;
    signed = await call('extensions.install', { source: 'crx' }) as ExtensionState;
    await call('extensions.permission', { id: signed.id, mode: 'all-sites', token: signed.token });
    assert.equal(platform.context(shell).session.extensions.getExtension(candidate.id)?.version, '2.0.0');
    await call('extensions.permission', { id: candidate.id, mode: 'off' });
    assert.equal((await row(candidate.id))?.running, false);
    await eventually(() => Object.values(platform.context(shell).session.serviceWorkers.getAllRunning())
      .some((worker) => worker.scope.startsWith(`chrome-extension://${candidate.id}/`)),
    (running) => !running, 'Off removes live extension worker');

    selection = join(root, 'wrapped.zip');
    const zip = zipFixture(files({ ...base, name: 'Sapifortis ZIP Marker' }, 'zip-enabled')
      .map(([name, bytes]) => [`wrapper/${name}`, bytes]));
    await writeFile(selection, zip);
    const zipCandidate = await call('extensions.install', { source: 'zip' }) as ExtensionState;
    assert.ok(zipCandidate.compatibility?.scan.available);
    await call('extensions.permission', { id: zipCandidate.id, mode: 'all-sites', token: zipCandidate.token });
    assert.equal((await row(zipCandidate.id))?.running, true);
    await call('browser.navigate', { url: new URL('/one', site).href });
    await waitForPage('Fixture one');
    assert.equal(await eventually(mark, (value) => value === 'zip-enabled', 'wrapped ZIP content script'), 'zip-enabled');
    assert.equal(await content('document.body.dataset.oldMarker ?? "absent"'), 'absent');

    const privateWindow = await platform.openWindow({ privateMode: true, url: new URL('/two?fixture-private=1', site).href });
    const privateShell = webContents.getAllWebContents().find((contents) => platform.owns(contents) && contents !== shell);
    assert.ok(privateShell);
    assert.equal(platform.context(privateShell).session.isPersistent(), false);
    assert.deepEqual(await platform.handle(privateShell, 'extensions.list'), []);
    await eventually(() => platform.context(privateShell).activeContents?.getTitle(), (value) => value === 'Fixture two', 'private loaded');
    assert.equal(await platform.context(privateShell).activeContents!.executeJavaScript('document.body.dataset.sapifortisMarker ?? "absent"'), 'absent');
    assert.ok(visits.every(({ profileId, url }) => profileId === 'default' && !url.includes('fixture-private')));
    privateWindow.close();
    const workspace = await call('browser.workspaces.create', { label: 'Fixture isolated', isolated: true }) as { activeId: string };
    assert.notEqual(platform.context(shell).profileId, 'default');
    assert.deepEqual(await extensions(), []);
    await call('browser.workspaces.switch', { id: 'personal' });
    assert.equal(platform.context(shell).profileId, 'default');
    assert.equal((await state()).tabs.length, 2);
    await call('browser.open', { url: new URL('/two', site).href, background: true });
    await call('browser.workspaces.remove', { id: workspace.activeId });
    await call('browser.profiles.create', { label: 'Fixture browser profile', color: 'violet' });
    const profileShell = webContents.getAllWebContents().find((contents) => platform.owns(contents) &&
      platform.context(contents).profileId !== 'default');
    assert.ok(profileShell);
    const profile = platform.context(profileShell);
    await assert.rejects(call('browser.profiles.archive', { id: profile.profileId }), /Close the profile windows/u);
    assert.equal(platform.context(shell).profileId, 'default');
    assert.notEqual(profile.session, platform.context(shell).session);
    assert.equal(profile.session.isPersistent(), true);
    await platform.handle(profileShell, 'browser.navigate', { url: new URL('/two?profile=separate', site).href });
    await eventually(() => platform.context(profileShell).activeContents?.getTitle(), value => value === 'Fixture two', 'profile page');
    await platform.handle(profileShell, 'browser.profiles.rename', { id: profile.profileId, label: 'Renamed browser profile' });
    const firstProfileShellId = profileShell.id;
    profile.window.close();
    await call('browser.profiles.open', { id: profile.profileId });
    const reopenedProfile = webContents.getAllWebContents().find((contents) => platform.owns(contents) &&
      platform.context(contents).profileId === profile.profileId);
    assert.ok(reopenedProfile && reopenedProfile.id !== firstProfileShellId);
    assert.equal(platform.context(reopenedProfile).session, profile.session);
    const profileState = await platform.handle(reopenedProfile, 'browser.state') as {
      url: string; profiles: { id: string; label: string; color: string }[];
    };
    assert.equal(profileState.url, new URL('/two', site).href);
    assert.equal(profileState.profiles.find(({ id }) => id === profile.profileId)?.label, 'Renamed browser profile');
    assert.equal(profileState.profiles.find(({ id }) => id === profile.profileId)?.color, 'violet');
    await call('browser.profiles.open', { id: profile.profileId });
    assert.equal(webContents.getAllWebContents().filter((contents) => platform.owns(contents) &&
      platform.context(contents).profileId === profile.profileId).length, 1);
    const arrangement = await platform.handle(reopenedProfile, 'browser.workspaces.create',
      { label: 'Second profile workspace' }) as { workspaces: { profileId: string }[] };
    assert.equal(platform.context(reopenedProfile).profileId, profile.profileId);
    assert.deepEqual(arrangement.workspaces.map(({ profileId }) => profileId), [profile.profileId, profile.profileId]);
    assert.ok((await call('browser.workspaces.list') as { workspaces: { profileId: string }[] })
      .workspaces.every(({ profileId }) => profileId === 'default'));
    const chosenWorkspace = (await platform.handle(reopenedProfile, 'browser.state') as { workspaceId: string }).workspaceId;
    platform.context(reopenedProfile).window.close();
    await call('browser.profiles.startup', { id: profile.profileId });
    await call('browser.profiles.archive', { id: profile.profileId });
    await assert.rejects(call('browser.profiles.open', { id: profile.profileId }), /Restore this profile/u);
    const profileRows = (await call('browser.state') as { profiles: { id: string; archived: boolean; startup: boolean }[] }).profiles;
    assert.equal(profileRows.find(({ id }) => id === profile.profileId)?.archived, true);
    assert.ok(profileRows.every(({ startup }) => !startup));
    await call('browser.profiles.restore', { id: profile.profileId });
    await call('browser.profiles.open', { id: profile.profileId });
    const restoredProfile = webContents.getAllWebContents().find(contents => platform.owns(contents) &&
      platform.context(contents).profileId === profile.profileId);
    assert.ok(restoredProfile);
    assert.equal((await platform.handle(restoredProfile, 'browser.state') as { workspaceId: string }).workspaceId, chosenWorkspace);
    platform.context(restoredProfile).window.close();
    await call('browser.profiles.guest');
    const guest = webContents.getAllWebContents().find(contents => platform.owns(contents) && platform.context(contents).privateMode);
    assert.ok(guest);
    assert.equal(platform.context(guest).session.isPersistent(), false);
    assert.equal((await platform.handle(guest, 'browser.state') as { guestMode: boolean }).guestMode, true);
    platform.context(guest).window.close();
    await call('browser.workspaces.switch', { id: 'work' });
    await call('browser.workspaces.switch', { id: 'personal' });
    await call('browser.profiles.startup', { id: profile.profileId });
    await writeFile(join(root, 'expected.json'), JSON.stringify({ enabled: zipCandidate.id, disabled: candidate.id,
      startupProfile: profile.profileId, startupWorkspace: chosenWorkspace }));
    assert.equal(window.isVisible(), !hiddenTestWindow);
    console.log(JSON.stringify({ phase, versions: process.versions, apiProbe, devToolsDispatch,
      checks: ['trusted preload only', 'real document', 'Chrome Web Store listing opens an Electron tab without installing',
        'trusted menu z-order preserves live website bounds and visibility',
        'Back/Forward', 'Reader', 'Find', 'group/vertical/split',
        ...(hiddenTestWindow ? ['HTML fullscreen entry and exit with the native window hidden'] : []),
        'folder script and CSS', 'extension popup + MV3 worker', 'declined then approved scoped CRX3 update',
        'actual Off', 'wrapped ZIP', 'isolated and private sessions', 'named profile window isolation and reopen'] }));
  } finally {
    platform.dispose();
    data?.close();
  }
}

void run().then(() => app.exit(0), (error: unknown) => {
  console.error(error);
  app.exit(1);
});
