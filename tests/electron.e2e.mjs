import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  active, chromeUrl, disposableDirectory, fixtureServer, invoke, launchBrowser,
  pdfFixture, removeDisposable, state, until,
} from './browser-fixture.mjs';

const fixture = await fixtureServer();
const profile = await disposableDirectory();
const screenshots = 'test-results/screenshots';
await mkdir(screenshots, { recursive: true });
let browser;
let shell;
let completed = 0;

const ok = async (action, page = shell) => {
  const result = await invoke(page, action);
  assert.equal(result.ok, true, result.message || action.type);
  return result;
};
const check = async (name, verify) => {
  await verify();
  console.log(`PASS ${name}`);
  completed++;
};
const at = (route) => `${fixture.origin}${route}`;
const waitSite = (route, page = shell) => until(async () => {
  const tab = active(await state(page));
  return tab?.url === at(route) && !tab.loading && !tab.error ? tab : null;
}, `committed ${route}`);
const pageRead = (url, expression) => browser.app.evaluate(({ webContents }, data) => {
  const page = webContents.getAllWebContents().find((part) => part.getURL() === data.url);
  if (!page) throw Error('Controlled webpage was not found.');
  return page.executeJavaScript(data.expression);
}, { url, expression });
const viewBounds = () => browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].contentView.children
  .map((view) => ({ url: view.webContents?.getURL(), ...view.getBounds() })));
const shoot = async (filename) => shell.screenshot({ path: path.join(screenshots, filename), animations: 'disabled' });

async function closeBrowser(browser) {
  const child = browser.app.process();
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  if (exited()) return;
  // An inspector evaluation can interrupt a synchronous Vault write. Queue quit on Electron's event loop.
  await browser.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await until(exited, 'Electron fixture shutdown');
}

try {
  browser = await launchBrowser(profile);
  ({ shell } = browser);

  await check('trusted renderer, branded home and packaged-independent native addon', async () => {
    await shell.getByRole('heading', { name: 'Sapifortis', exact: true }).waitFor();
    const snapshot = await state(shell);
    assert.equal(snapshot.settings.language, 'en');
    assert.equal(snapshot.settings.theme, 'midnight');
    assert.equal(await browser.app.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox')), false);
    await until(async () => (await state(shell)).privacy.available, 'compiled filter');
    await shoot('midnight-home.png');
  });

  await check('all four themes, adaptive selection and custom validation', async () => {
    for (const [theme, color] of [['matrix', '#080F0B'], ['nordic', '#F1F4F8'], ['silicon', '#000000'], ['adaptive', null]]) {
      await ok({ type: 'settings', patch: { theme } });
      await until(async () => (await state(shell)).settings.theme === theme, theme);
      if (color) {
        await shell.waitForFunction((value) => document.querySelector('.app')?.getAttribute('style')?.toLowerCase().includes(value.toLowerCase()), color);
        await shoot(`${theme}-home.png`);
      }
    }
    const theme = { id: 'custom:fixture', name: 'Fixture theme',
      colors: { background: '#121316', surface: '#202227', accent: '#BBE8FC', text: '#F6F6FB' }, radius: 10 };
    await ok({ type: 'theme:save', theme });
    await ok({ type: 'settings', patch: { theme: theme.id } });
    assert.equal((await state(shell)).settings.theme, theme.id);
    assert.equal((await invoke(shell, { type: 'theme:save', theme: { ...theme, colors: { ...theme.colors, text: '#222222' } } })).ok, false);
    await ok({ type: 'settings', patch: { theme: 'midnight', motion: 'reduced' } });
  });

  await check('minimum window layout and reduced motion render in Windows', async () => {
    const original = await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getSize());
    await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(800, 535));
    await shell.waitForFunction(() => window.innerWidth >= 798 && window.innerWidth <= 805);
    assert.equal(await shell.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), true);
    await shoot('minimum-window.png');
    await browser.app.evaluate(({ BaseWindow }, size) => BaseWindow.getAllWindows()[0].setSize(...size), original);
  });

  await check('English, Turkish and Swedish are switchable in Language Manager', async () => {
    await shell.getByRole('button', { name: 'Browser menu' }).click();
    await shell.getByRole('menuitem', { name: 'Language Manager', exact: true }).click();
    const language = shell.locator('select:has(option[value="en-US"]):has(option[value=sv])').first();
    await language.selectOption('tr');
    await shell.waitForFunction(() => document.documentElement.lang === 'tr');
    assert.equal(await shell.locator('#performance-heading').count(), 0);
    await shoot('turkish-settings.png');
    await language.selectOption('sv');
    await shell.waitForFunction(() => document.documentElement.lang === 'sv');
    assert.equal(await shell.locator('#performance-heading').count(), 0);
    await shoot('swedish-settings.png');
    const localized = await shell.locator('body').innerText();
    assert.match(localized, /Språk/);
    await language.selectOption('en-US');
    await shell.waitForFunction(() => document.documentElement.lang === 'en-US');
  });

  await check('remote Chromium navigation, back and forward, real favicon and trusted HTTP state', async () => {
    await ok({ type: 'panel', panel: 'browse' });
    const input = shell.locator('.omnibox').getByRole('textbox', { name: 'Search or enter a URL' });
    await input.fill(at('/redirect'));
    await input.press('Enter');
    await waitSite('/article');
    await until(async () => active(await state(shell))?.favicon?.startsWith('data:image/png;'), 'validated real favicon');
    assert.equal(await pageRead(at('/article'), 'document.title'), 'Sapifortis field notes');
    await shell.getByText('Not secure', { exact: true }).first().waitFor();
    await until(async () => (await viewBounds()).some((view) => view.url === at('/article') && view.width > 500 && view.y >= 76), 'visible native webpage bounds');
    await browser.app.evaluate(async ({ BaseWindow, webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      BaseWindow.getAllWindows()[0].focus();
      page.focus();
      const point = await page.executeJavaScript(`(() => {
        const target = document.querySelector('#next');
        target.scrollIntoView({ block: 'center' });
        const rect = target.getBoundingClientRect();
        return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
      })()`);
      page.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      page.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    }, at('/article'));
    await waitSite('/second');
    await ok({ type: 'back' });
    await waitSite('/article');
    await ok({ type: 'forward' });
    await waitSite('/second');
    await ok({ type: 'back' });
    await waitSite('/article');
  });

  await check('no bridge or Node globals in a site, local UI scheme unreachable, scripted popup denied', async () => {
    const before = (await state(shell)).tabs.length;
    await ok({ type: 'navigate', input: at('/unsolicited') });
    await waitSite('/unsolicited');
    const remote = await pageRead(at('/unsolicited'), `(async () => ({
      bridge: typeof window.sapifortis,
      require: typeof window.require,
      process: typeof window.process,
      popup: window.fixturePopup,
      internal: await fetch('${chromeUrl}').then((res) => res.ok, () => false),
    }))()`);
    assert.deepEqual(remote, { bridge: 'undefined', require: 'undefined', process: 'undefined', popup: false, internal: false });
    assert.equal((await state(shell)).tabs.length, before);
    assert.equal(fixture.requests.some((req) => req.url === '/popup-target'), false);
    assert.equal((await invoke(shell, { type: 'navigate', input: 'file:///fixture.txt' })).ok, false);
    assert.equal((await invoke(shell, { type: 'settings', patch: { language: 'unknown' } })).ok, false);
    assert.equal((await invoke(shell, { type: 'terminal', input: '/invalid-command' })).ok, false);
  });

  await check('a sensitive permission is denied and a failed HTTPS handshake is not rendered', async () => {
    await browser.app.evaluate(async ({ BaseWindow, webContents }, url) => {
      BaseWindow.getAllWindows()[0].focus();
      const contents = webContents.getAllWebContents().find((item) => item.getURL() === url);
      contents.focus();
      await contents.executeJavaScript('Notification.requestPermission().then((value) => window.fixturePermission = value); void 0', true);
    }, at('/unsolicited'));
    const verdict = await until(async () => {
      const { permissionPrompt } = await state(shell);
      if (permissionPrompt) return permissionPrompt;
      return await pageRead(at('/unsolicited'), 'window.fixturePermission');
    }, 'permission to be denied or presented to the user');
    if (typeof verdict === 'object') {
      assert.equal(verdict.origin, fixture.origin);
      assert.equal(verdict.permission, 'notifications');
      await ok({ type: 'permission:resolve', id: verdict.id, decision: 'deny' });
    }
    await until(async () => (await pageRead(at('/unsolicited'), 'window.fixturePermission')) === 'denied', 'denied notification permission');
    const target = at('/invalid-https').replace('http:', 'https:');
    await ok({ type: 'navigate', input: target });
    await until(async () => {
      const tab = active(await state(shell));
      return tab?.url === target && tab.error && !tab.loading;
    }, 'visible failed HTTPS state');
    assert.equal((await viewBounds()).some((view) => view.url === target), false);
  });

  await check('bookmark, history and Reader Mode show the actual loopback article', async () => {
    await ok({ type: 'navigate', input: at('/article') });
    await waitSite('/article');
    await shell.getByRole('button', { name: 'Bookmark this page' }).click();
    await until(async () => (await state(shell)).bookmarks.some((row) => row.url === at('/article')), 'bookmarked article');
    assert.ok((await state(shell)).history.some((row) => row.url === at('/article')));
    await ok({ type: 'reader:open' });
    await shell.getByRole('heading', { name: 'Sapifortis field notes', exact: true }).waitFor();
    assert.match((await state(shell)).reader.paragraphs.join(' '), /field measurements/);
    await shoot('reader.png');
    await ok({ type: 'panel', panel: 'browse' });
  });

  await check('tabs, vertical layout, split native view bounds, pinning and reopen', async () => {
    const original = (await state(shell)).activeTabId;
    await ok({ type: 'tabs:new', url: at('/second') });
    const second = await waitSite('/second');
    await ok({ type: 'tabs:pin', id: second.id });
    await ok({ type: 'tabs:split', id: original });
    await ok({ type: 'settings', patch: { verticalTabs: true } });
    await shell.getByRole('complementary', { name: 'Vertical tabs' }).waitFor();
    const panes = await until(async () => {
      const children = (await viewBounds()).filter((view) => view.url?.startsWith(fixture.origin));
      return children.length === 2 ? children : null;
    }, 'both split views');
    assert.equal(panes[0].y, panes[1].y);
    assert.ok(panes[0].x + panes[0].width <= panes[1].x || panes[1].x + panes[1].width <= panes[0].x);
    await ok({ type: 'tabs:unsplit' });
    await ok({ type: 'tabs:close', id: second.id });
    assert.equal((await state(shell)).tabs.some((tab) => tab.id === second.id), false);
    await ok({ type: 'tabs:reopen' });
    assert.equal((await waitSite('/second')).pinned, true);
    await ok({ type: 'tabs:new' });
    await shoot('vertical-home.png');
    await ok({ type: 'settings', patch: { verticalTabs: false } });
  });

  await check('Default keeps Home controls available and honors Matrix motion preferences', async () => {
    const { background, animateBackground, minimalHome, motion } = (await state(shell)).settings;
    await ok({ type: 'settings', patch: { background: true, animateBackground: true, minimalHome: false, motion: 'full' } });
    assert.equal((await state(shell)).settings.memoryMode, 'epic-light');
    assert.equal(await shell.locator('.app').getAttribute('data-simplified'), 'true');
    assert.equal(await shell.locator('.home-widgets .widget').count(), 4);
    assert.equal(await shell.getByRole('region', { name: 'Calculator' }).count(), 1);
    assert.equal(await shell.locator('.shortcuts').count(), 0);
    const stream = shell.locator('.matrix-stream').first();
    await stream.waitFor();
    const streamTransform = () => stream.evaluate((lane) => getComputedStyle(lane, '::before').transform);
    const start = await streamTransform();
    assert.notEqual(start, 'none');
    await until(async () => (await streamTransform()) !== start, 'independent Matrix stream moves');
    const provider = shell.getByRole('combobox', { name: 'Search engine' });
    for (const theme of ['midnight', 'nordic', 'matrix', 'silicon']) {
      await ok({ type: 'settings', patch: { theme } });
      await shell.waitForFunction((id) => document.querySelector('.app')?.dataset.theme === id, theme);
      assert.equal(await provider.evaluate((select) => getComputedStyle(select).backgroundColor),
        await shell.locator('.home-search').evaluate((search) => getComputedStyle(search).backgroundColor), theme);
    }
    await ok({ type: 'settings', patch: { theme: 'midnight', motion: 'reduced' } });
    await shell.locator('.matrix-rain').waitFor({ state: 'hidden' });
    await ok({ type: 'settings', patch: { motion: 'system' } });
    await shell.emulateMedia({ reducedMotion: 'reduce' });
    await shell.locator('.matrix-rain').waitFor({ state: 'hidden' });
    await shell.emulateMedia({ reducedMotion: 'no-preference' });
    await stream.waitFor();
    await ok({ type: 'settings', patch: { animateBackground: false } });
    assert.equal(await shell.locator('.matrix-rain').count(), 0);
    assert.notEqual(await shell.locator('.home-wallpaper').evaluate((wallpaper) => getComputedStyle(wallpaper, '::before').backgroundImage), 'none');
    await shell.getByRole('group', { name: 'Navigation' }).waitFor();
    await shell.getByRole('button', { name: 'Customize Home' }).click();
    assert.equal(await shell.locator('#performance-heading').count(), 0);
    await ok({ type: 'panel', panel: 'browse' });
    await ok({ type: 'settings', patch: { background, animateBackground, minimalHome, motion } });
  });

  await check('Default applies across windows without a performance or capacity setting', async () => {
    assert.equal((await state(shell)).settings.memoryMode, 'epic-light');
    assert.equal((await state(shell)).inactivityAvailable, false);
    await ok({ type: 'navigate', input: at('/memory-state') });
    const page = await waitSite('/memory-state');
    const marker = await pageRead(at('/memory-state'), `(() => {
      const input = document.body.appendChild(document.createElement('input'));
      input.id = 'scratch';
      input.value = 'fixture-unsaved';
      return performance.timeOrigin;
    })()`);
    const priorWindows = await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((next) => next.id));
    await ok({ type: 'window:new' });
    const second = await until(() => browser.app.context().pages().find((entry) => entry !== shell && entry.url() === chromeUrl),
      'second normal window');
    await ok({ type: 'panel', panel: 'settings' });
    assert.equal(await shell.locator('#performance-heading').count(), 0);
    for (const patch of [{ memoryMode: 'balanced' }, { ultraHeavyKeepActive: 2 }, { heavyKeepActive: 5 }]) {
      assert.equal((await invoke(shell, { type: 'settings', patch })).ok, false);
    }
    await until(async () => (await state(second)).settings.memoryMode === 'epic-light', 'fixed profile in the second window');
    assert.equal((await state(second)).keepActive.capacity, 0);
    assert.deepEqual(await pageRead(at('/memory-state'), '[performance.timeOrigin, document.querySelector("#scratch").value]'),
      [marker, 'fixture-unsaved']);
    assert.ok((await state(shell)).tabs.find((tab) => tab.id === page.id).protections.includes('unknown'));
    await browser.app.evaluate(({ BaseWindow }, previous) => {
      const added = BaseWindow.getAllWindows().filter((next) => !previous.includes(next.id));
      if (added.length !== 1) throw Error('The fixture did not create exactly one new window.');
      added[0].close();
    }, priorWindows);
    await ok({ type: 'panel', panel: 'resources' });
    await shell.getByText('Browser working set', { exact: false }).waitFor();
    const sampled = await state(shell);
    assert.ok(sampled.resources.some(({ pid, createdAt }) => pid > 0 && createdAt > 0));
    assert.ok(sampled.resourceSummary.tabs.some(({ id, pid }) => id === page.id && pid > 0));
    await until(async () => (await state(shell)).resourceSummary.sampledAt > sampled.resourceSummary.sampledAt, 'second resource sample');
    await ok({ type: 'panel', panel: 'browse' });
    assert.deepEqual((await state(shell)).resources, []);
  });

  await check('manual unload leaves explicitly protected pages, split panes and page input intact', async () => {
    const original = await waitSite('/memory-state');
    await ok({ type: 'tabs:new', url: at('/memory-foreground') });
    await waitSite('/memory-foreground');
    const checkReason = async (reason) => {
      assert.ok((await state(shell)).tabs.find((tab) => tab.id === original.id).protections.includes(reason));
      assert.equal((await invoke(shell, { type: 'tabs:discard', id: original.id })).ok, false);
    };
    await ok({ type: 'tabs:protect', id: original.id, enabled: true });
    await checkReason('tab');
    await ok({ type: 'tabs:protect', id: original.id, enabled: false });
    await ok({ type: 'tabs:protectOrigin', id: original.id, origin: fixture.origin, enabled: true });
    await checkReason('origin');
    await ok({ type: 'tabs:protectOrigin', id: original.id, origin: fixture.origin, enabled: false });
    await ok({ type: 'tabs:split', id: original.id });
    await checkReason('split');
    await ok({ type: 'tabs:unsplit' });
    assert.equal(await pageRead(at('/memory-state'), 'document.querySelector("#scratch").value'), 'fixture-unsaved');
  });

  await check('the fixed profile blocks new keep-active assignments through the tab menu and IPC', async () => {
    const previous = (await state(shell)).activeTabId;
    await ok({ type: 'tabs:new', url: at('/slot-one') });
    const tab = await waitSite('/slot-one');
    assert.equal((await invoke(shell, { type: 'tabs:keepActive', id: tab.id, enabled: true })).ok, false);
    const selected = shell.locator('.tab-select[aria-current="page"]');
    await selected.click({ button: 'right' });
    assert.equal(await shell.getByRole('menuitem', { name: 'Keep active indefinitely' }).count(), 0);
    await shell.keyboard.press('Escape');
    await ok({ type: 'tabs:close', id: tab.id });
    await ok({ type: 'tabs:select', id: previous });
    assert.deepEqual((await state(shell)).keepActive, { used: 0, capacity: 0, assignments: [] });
  });

  await check('bookmark import previews are cancellable and source-bound before nested vault and HTML writes', async () => {
    const source = path.join(profile, 'same-import.html');
    const output = path.join(profile, 'same-export.html');
    const original = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><H3>İzmir &amp; Åland</H3><DL><DT><H3>資料</H3><DL>'
      + `<DT><A HREF="${at('/memory-bookmark')}">İpek</A></DL></DL></DL>`;
    await writeFile(source, original);
    await browser.app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.source] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths.output });
      dialog.showMessageBox = async () => ({ response: 0 });
    }, { source, output });
    await ok({ type: 'panel', panel: 'settings' });
    await shell.getByRole('heading', { name: 'Import & Export' }).waitFor();
    const transfer = shell.getByRole('combobox', { name: 'Data to transfer' });
    await transfer.selectOption('history');
    await shell.getByRole('button', { name: 'Export history' }).waitFor();
    await transfer.selectOption('passwords');
    await shell.getByRole('button', { name: 'Export encrypted passwords' }).waitFor();
    await transfer.selectOption('bookmarks');
    await ok({ type: 'bookmark:importBrowser', source: 'html' });
    assert.equal((await state(shell)).bookmarks.some((bookmark) => bookmark.title === 'İpek'), false);
    await browser.app.evaluate(({ dialog }, file) => {
      dialog.showMessageBox = async () => {
        process.getBuiltinModule('fs').appendFileSync(file, '\n<!-- fixture changed after preview -->');
        return { response: 1 };
      };
    }, source);
    assert.equal((await invoke(shell, { type: 'bookmark:importBrowser', source: 'html' })).ok, false);
    assert.equal((await state(shell)).bookmarks.some((bookmark) => bookmark.title === 'İpek'), false);
    await browser.app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await ok({ type: 'bookmark:importBrowser', source: 'html' });
    await ok({ type: 'bookmark:importBrowser', source: 'html' });
    const imported = await state(shell);
    assert.equal(imported.bookmarks.filter((bookmark) => bookmark.title === 'İpek').length, 1);
    assert.ok(imported.bookmarkFolderTree.some((folder) => folder.name === '資料' && folder.parentId));
    await ok({ type: 'bookmark:export' });
    assert.match(await readFile(output, 'utf8'), /<H3>İzmir &amp; Åland<\/H3>[\s\S]*<H3>資料<\/H3>[\s\S]*>İpek<\/A>/u);
    assert.match(await readFile(source, 'utf8'), /<!-- fixture changed after preview -->/u);
    await ok({ type: 'panel', panel: 'browse' });
  });

  await check('workspace profile cookies and private history stay separate', async () => {
    await ok({ type: 'navigate', input: at('/set-cookie') });
    await waitSite('/set-cookie');
    assert.match(await pageRead(at('/set-cookie'), 'document.cookie'), /sapifortis_fixture=regular/);
    await ok({ type: 'workspace:create', name: 'Fixture isolated research', isolated: true });
    await ok({ type: 'navigate', input: at('/isolated-check') });
    await waitSite('/isolated-check');
    assert.equal(await pageRead(at('/isolated-check'), 'document.cookie'), '');
    await ok({ type: 'workspace:select', id: 'personal' });
    await waitSite('/set-cookie');
    await ok({ type: 'window:private' });
    const privateShell = await until(async () => {
      for (const page of browser.app.context().pages()) {
        if (page !== shell && page.url() === chromeUrl && (await state(page).catch(() => null))?.private) return page;
      }
      return null;
    }, 'private browser window');
    await ok({ type: 'navigate', input: at('/private-check') }, privateShell);
    await waitSite('/private-check', privateShell);
    assert.equal(await pageRead(at('/private-check'), 'document.cookie'), '');
    assert.deepEqual((await state(privateShell)).history, []);
    assert.equal((await state(shell)).history.some((entry) => entry.url === at('/private-check')), false);
    await browser.app.evaluate(async ({ BaseWindow }) => {
      for (const win of BaseWindow.getAllWindows()) {
        const chrome = win.contentView.children[0]?.webContents;
        if (chrome && await chrome.executeJavaScript('window.sapifortis.getState().then((state) => state.private)')) {
          win.close();
          return;
        }
      }
    });
  });

  await check('PDF.js renders and searches a local file through the real browser panel', async () => {
    const file = path.join(profile, 'fixture.pdf');
    await writeFile(file, pdfFixture());
    await browser.app.evaluate(({ dialog }, pdf) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pdf] });
    }, file);
    await ok({ type: 'panel', panel: 'pdf' });
    await shell.getByRole('button', { name: /Open PDF/ }).first().click();
    await shell.waitForFunction(() => Boolean(document.querySelector('canvas')?.width > 100), {}, { timeout: 12_000 });
    await shell.waitForFunction(() => document.querySelector('.textLayer')?.textContent?.includes('Sapifortis PDF fixture'), {}, { timeout: 12_000 });
    await shell.getByRole('textbox', { name: 'Find text in PDF' }).fill('PDF fixture');
    await shell.getByRole('button', { name: 'Find next' }).click();
    await shell.getByText('Text found on page 1', { exact: true }).waitFor();
    const copy = path.join(profile, 'saved-fixture.pdf');
    await browser.app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, copy);
    await shell.getByRole('button', { name: 'Save PDF copy' }).click();
    await until(async () => readFile(copy).then((bytes) => bytes.equals(pdfFixture()), () => false), 'byte-identical saved PDF');
    await shoot('pdf-studio.png');
    await ok({ type: 'panel', panel: 'browse' });
  });

  await check('trusted local backup workflow, restore confirmation, and website language preference', async () => {
    const file = path.join(profile, 'fixture-backup.json');
    await browser.app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    }, file);
    await ok({ type: 'settings', patch: { language: 'tr', siteLanguage: 'tr' } });
    await ok({ type: 'backup:export', sections: ['settings', 'bookmarks'] });
    const backup = await readFile(file, 'utf8');
    assert.match(backup, /"language":\s*"tr"/);
    assert.doesNotMatch(backup, /sapifortis_fixture=regular|private-check/);
    await ok({ type: 'settings', patch: { language: 'en', siteLanguage: 'en-US' } });
    await ok({ type: 'backup:restore' });
    assert.equal((await state(shell)).settings.language, 'tr');
    assert.equal((await state(shell)).settings.siteLanguage, 'tr');
    await ok({ type: 'tabs:new', url: at('/language-header') });
    await waitSite('/language-header');
    assert.match(fixture.requests.find((entry) => entry.url === '/language-header')?.language ?? '', /^tr/);
    await ok({ type: 'settings', patch: { language: 'sv' } });
    assert.equal((await state(shell)).settings.siteLanguage, 'tr');
    await ok({ type: 'settings', patch: { siteLanguage: 'sv' } });
    await ok({ type: 'navigate', input: at('/updated-language-header') });
    await waitSite('/updated-language-header');
    assert.match(fixture.requests.find((entry) => entry.url === '/updated-language-header')?.language ?? '', /^sv/);
  });

  await check('confirmed site-data clearing removes fixture cookies from the active profile', async () => {
    assert.match(await pageRead(at('/updated-language-header'), 'document.cookie'), /sapifortis_fixture=regular/);
    await ok({ type: 'privacy:clearSiteData' });
    assert.equal(await pageRead(at('/updated-language-header'), 'document.cookie'), '');
  });

  const persistedTab = (await state(shell)).activeTabId;
  await closeBrowser(browser);
  browser = await launchBrowser(profile);
  ({ shell } = browser);
  await check('persistent language, active workspace tabs and fixed Default survive a process restart', async () => {
    await shell.waitForFunction(() => document.documentElement.lang === 'sv');
    await waitSite('/updated-language-header');
    const restored = await state(shell);
    assert.equal(restored.settings.language, 'sv');
    assert.equal(restored.settings.memoryMode, 'epic-light');
    assert.equal(restored.activeTabId, persistedTab);
    assert.equal(active(restored).keepActive, 'none');
    assert.ok(restored.bookmarks.some((row) => row.url === at('/article')));
    assert.ok(restored.workspaces.some((entry) => entry.name === 'Fixture isolated research'));
    assert.equal(restored.history.some((row) => row.url === at('/private-check')), false);
  });

  console.log(`${completed} application end-to-end checks passed.`);
} finally {
  try {
    if (browser) await closeBrowser(browser);
  } finally {
    await fixture.close();
    await removeDisposable(profile).catch((error) => console.warn('Could not remove disposable fixture profile:', error.code));
  }
}
