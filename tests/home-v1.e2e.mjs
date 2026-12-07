import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  active, chromeUrl, delay, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until,
} from './browser-fixture.mjs';

const fixture = await fixtureServer();
const profile = await disposableDirectory();
const evidence = path.join('evidence', 'v1.0.0');
const legacyFile = path.join('test-results', 'v1-legacy.sqlite');
const existingNote = 'Pre-upgrade local note, UTF-8 å, ö, and ğ.';
const newNote = 'Only the regular fixture profile can see this note.';
const legacyShortcut = { id: 'legacy-link', name: 'Legacy fixture shortcut', url: 'https://example.test/' };
const savedBookmark = 'Sapifortis field notes';
let browser;

async function action(value, shell = browser.shell) {
  const result = await invoke(shell, value);
  assert.equal(result.ok, true, result.message || value.type);
  return result;
}

async function site(route) {
  await until(async () => {
    const tab = active(await state(browser.shell));
    return tab?.url === `${fixture.origin}${route}` && !tab.loading && !tab.error;
  }, `loopback page ${route}`);
}

async function closeBrowser() {
  const closing = browser;
  browser = undefined;
  if (!closing) return;
  const child = closing.app.process();
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  if (exited()) return;
  await closing.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
  await until(exited, 'Electron fixture shutdown');
}

async function seedLegacyProfile() {
  browser = await launchBrowser(profile);
  assert.equal(Object.hasOwn(await state(browser.shell), 'ai'), false, 'Build the pre-v1 browser before seeding the migration fixture.');
  await action({ type: 'settings', patch: { searchEngine: 'bing', backgroundOpacity: 16 } });
  await action({ type: 'widgets', widgets: [{ id: 'notes', span: 2, visible: true }] });
  await action({ type: 'shortcuts', shortcuts: [legacyShortcut] });
  await action({ type: 'notes', text: existingNote });
  await action({ type: 'navigate', input: `${fixture.origin}/article` });
  await site('/article');
  await action({ type: 'bookmark:toggle' });
  await action({ type: 'home' });
  await closeBrowser();
  await mkdir(path.dirname(legacyFile), { recursive: true });
  await copyFile(path.join(profile, 'vault.sqlite'), legacyFile);
  console.log('PASS seeded the legacy SQLite fixture using the pre-v1 Electron browser');
}

async function verifyLegacyProfile() {
  await copyFile(legacyFile, path.join(profile, 'vault.sqlite'));
  browser = await launchBrowser(profile);
  const snapshot = await state(browser.shell);
  assert.equal(snapshot.version, '1.0.0');
  assert.equal(snapshot.settings.searchEngine, 'bing');
  assert.equal(snapshot.settings.backgroundOpacity, 16);
  assert.equal(snapshot.notes, existingNote);
  assert.deepEqual(snapshot.shortcuts, [legacyShortcut]);
  assert.ok(snapshot.widgets.some((item) => item.id === 'notes' && item.visible && item.span === 2));
  assert.ok(snapshot.bookmarks.some((item) => item.title === savedBookmark));
  assert.equal(snapshot.ai.enabled, false);
  console.log('PASS pre-v1 SQLite profile retains bookmark, Home settings, note, shortcut, widget and search provider');
}

async function verifyHome() {
  browser = await launchBrowser(profile);
  const { shell } = browser;
  assert.equal(await browser.app.evaluate(({ app }) => app.getPath('userData')), profile);
  const initial = await state(shell);
  assert.equal(initial.version, '1.0.0');
  assert.equal(initial.chromiumVersion, await browser.app.evaluate(() => process.versions.chrome));
  assert.equal(initial.ai.enabled, false);
  assert.equal(initial.settings.homeMode, 'web');
  const home = shell.getByRole('main', { name: 'Sapifortis Home' });
  const webField = home.getByRole('textbox', { name: 'Search the web or enter a URL' });
  await webField.waitFor();
  await mkdir(evidence, { recursive: true });
  const screenshot = (name) => shell.screenshot({ path: path.join(evidence, `${name}.png`), animations: 'disabled' });
  await screenshot('after-midnight-home');
  const size = await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getSize());
  await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(800, 535));
  await shell.waitForFunction(() => window.innerWidth <= 805);
  assert.ok(await shell.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
  await screenshot('after-narrow-home');
  await browser.app.evaluate(({ BaseWindow }, dimensions) => BaseWindow.getAllWindows()[0].setSize(...dimensions), size);
  console.log('PASS fresh Home, Web Search, private-by-default AI settings and product/engine versions');

  const noAiWorker = () => {
    const pid = browser.app.process().pid;
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    const pids = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process -Filter \"ParentProcessId = ${pid} AND Name = 'sapifortis-ai.exe'\" | Select-Object -ExpandProperty ProcessId`],
    { encoding: 'utf8', windowsHide: true });
    assert.equal(pids.trim(), '', 'No local inference worker should exist without an inference request and installed model.');
  };
  noAiWorker();

  const openCustomize = () => home.getByRole('button', { name: 'Customize Home' }).click();
  const closePanel = () => shell.getByRole('button', { name: 'Close panel' }).click();
  const focusHeading = async (target) => {
    await target.waitFor();
    await target.evaluate(element => element.scrollIntoView({ block: 'start' }));
  };
  await openCustomize();
  const customize = shell.getByRole('region', { name: 'Customize Home' });
  await focusHeading(customize.getByRole('heading', { name: 'Customize Home' }));
  await screenshot('after-customize-home');
  await customize.getByRole('button', { name: 'AI settings' }).click();
  const aiSettings = shell.getByRole('region', { name: 'AI settings' });
  await aiSettings.getByRole('heading', { name: 'Welcome to Sapifortis v1.0.0', exact: true }).waitFor();
  await screenshot('after-ai-onboarding');
  await aiSettings.getByRole('button', { name: 'Continue without AI' }).click();
  await until(async () => (await state(shell)).ai.onboarded, 'explicit continue without AI');
  assert.equal((await state(shell)).ai.enabled, false);
  await focusHeading(shell.getByRole('heading', { name: 'Updates', exact: true }));
  await shell.getByText('Installed version: v1.0.0', { exact: true }).waitFor();
  await shell.getByText(`Chromium version ${initial.chromiumVersion}`, { exact: true }).waitFor();
  await screenshot('after-version-information');
  await closePanel();
  console.log('PASS Customize Home, explicit first-run continue without AI, and rendered product/Chromium version information');

  // Replace the network interception handler for this disposable browsing session only.
  // Redirect the provider destination locally so the fixture query never leaves this machine.
  await browser.app.evaluate(({ session }, origin) => {
    const network = session.fromPartition('persist:sapifortis-shared');
    globalThis.homeV1Requests = [];
    network.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, ({ url }, done) => {
      if (url.startsWith(`${origin}/`)) return done({});
      globalThis.homeV1Requests.push(url);
      const target = new URL(url);
      if (url.startsWith('https://search.brave.com/search?') && target.searchParams.has('q')) {
        return done({ redirectURL: `${origin}/provider-redirect` });
      }
      return done({ cancel: true });
    });
  }, fixture.origin);
  const externalRequests = () => browser.app.evaluate(() => globalThis.homeV1Requests);

  await action({ type: 'settings', patch: { showAiHome: true, homeShowProvider: true } });
  await home.getByRole('combobox', { name: 'Search engine' }).selectOption('brave');
  await until(async () => (await state(shell)).settings.searchEngine === 'brave', 'shared search preference');
  const query = 'fixture search β 2026';
  await webField.fill(query);
  await webField.press('Enter');
  await site('/provider-redirect');
  const captured = await externalRequests();
  assert.equal(captured.length, 1);
  assert.equal(new URL(captured[0]).hostname, 'search.brave.com');
  assert.equal(new URL(captured[0]).searchParams.get('q'), query);
  noAiWorker();
  await action({ type: 'home' });
  await webField.fill(`${fixture.origin}/article`);
  await webField.press('Enter');
  await site('/article');
  await until(async () => active(await state(shell)).favicon, 'fixture page favicon');
  await action({ type: 'home' });
  assert.equal(active(await state(shell)).favicon, null);
  console.log('PASS provider selection, correctly encoded search and direct URL navigation through the real Home input');

  const marker = 'This distinctive AI prompt remains in the isolated candidate test.';
  const request = { type: 'ai:run', task: 'assistant', requestId: randomUUID(), prompt: marker };
  assert.equal((await invoke(shell, request)).ok, false);
  assert.equal((await invoke(shell, { type: 'ai:settings', patch: { threads: 999 } })).ok, false);
  assert.equal((await invoke(shell, { type: 'ai:apply', requestId: randomUUID() })).ok, false);
  await action({ type: 'ai:settings', patch: { enabled: true, onboarded: true } });
  await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
  const runtime = (await state(shell)).ai.runtimeAvailable;
  await screenshot(runtime ? 'after-ai-no-model' : 'after-ai-runtime-unavailable');
  assert.equal((await invoke(shell, { ...request, requestId: randomUUID() })).ok, false);
  await home.getByRole('button', { name: 'Web Search', exact: true }).first().click();
  assert.equal(await webField.inputValue(), '');
  await delay(200);
  assert.deepEqual(await externalRequests(), captured);
  assert.equal(active(await state(shell)).url, '');
  noAiWorker();
  console.log('PASS disabled, missing-model, invalid-resource and unknown-action requests are rejected; switching modes makes no provider request');

  await shell.getByRole('button', { name: 'Open AI sidebar', exact: true }).click();
  const sidebar = shell.getByRole('complementary', { name: 'Sapifortis AI' });
  await sidebar.getByRole('heading', { name: 'Sapifortis AI' }).waitFor();
  await screenshot('after-ai-sidebar');
  await sidebar.getByRole('button', { name: 'Close AI sidebar', exact: true }).click();
  await shell.getByRole('button', { name: 'Extension Hub', exact: true }).click();
  const extensionNav = shell.getByRole('group', { name: 'Extension Hub section' });
  await extensionNav.getByRole('button', { name: 'AI components', exact: true }).click();
  const components = shell.getByRole('region', { name: 'AI components' });
  await components.waitFor();
  assert.equal(await components.getByRole('checkbox').count(), 10);
  await screenshot('after-ai-components');
  await extensionNav.getByRole('button', { name: 'AI models', exact: true }).click();
  const models = shell.getByRole('region', { name: 'AI models' });
  await models.waitFor();
  assert.equal(await models.locator('.ai-model').count(), 4);
  await screenshot('after-ai-models');
  await closePanel();
  console.log('PASS native AI sidebar plus model and component management in the existing Extension Hub');

  const initialWorkspace = initial.workspaceId;
  await action({ type: 'settings', patch: { homeShowWidgets: true, homeWidgetColumns: 2, homeWidgetAlignment: 'start' } });
  const widgets = [{ id: 'notes', visible: true, span: 2 }, { id: 'clock', visible: true, span: 1 }];
  await action({ type: 'widgets', widgets });
  const note = home.getByRole('textbox', { name: 'Notes' });
  await note.fill(newNote);
  await home.getByRole('button', { name: 'Save note' }).click();
  await until(async () => (await state(shell)).notes === newNote, 'saved Home note');
  await home.locator('time').waitFor();
  assert.equal(await home.locator('.home-widgets').getAttribute('data-columns'), '2');
  assert.equal(await home.locator('.home-widgets .widget').first().getAttribute('data-span'), '2');
  await action({ type: 'settings', patch: { homeWidgetColumns: 3 } });
  await until(async () => (await state(shell)).settings.homeWidgetColumns === 3, 'three-column Home layout');
  await screenshot('after-configured-widgets');
  await openCustomize();
  await customize.getByRole('combobox', { name: 'Widget columns' }).selectOption('2');
  await until(async () => (await state(shell)).settings.homeWidgetColumns === 2, 'two-column Home setting');
  await customize.getByRole('checkbox', { name: 'Minimal Home' }).click();
  await until(async () => (await state(shell)).settings.minimalHome, 'Minimal Home setting');
  await closePanel();
  await webField.waitFor();
  assert.equal(await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).count(), 0);
  assert.equal(await home.locator('.home-widgets').count(), 0);
  assert.equal(await home.locator('.home-wallpaper').count(), 0);
  await screenshot('after-minimal-home');
  await openCustomize();
  await customize.getByRole('checkbox', { name: 'Minimal Home' }).click();
  await until(async () => !(await state(shell)).settings.minimalHome, 'restore full Home setting');
  const widgetSettings = shell.getByRole('heading', { name: 'Home widgets' });
  await focusHeading(widgetSettings);
  await shell.getByRole('button', { name: 'Move up · Clock and date' }).click();
  await screenshot('after-widget-settings');
  await closePanel();
  await shell.waitForFunction(() => document.querySelector('.home-widgets .widget')?.getAttribute('data-span') === '1');
  noAiWorker();
  console.log('PASS enabled widgets render actual note/date data, layout changes and widget reorder');

  await action({ type: 'workspace:create', name: 'Isolated Home fixture', isolated: true });
  const isolated = await until(async () => {
    const candidate = await state(shell);
    return candidate.workspaceId !== initialWorkspace ? candidate : null;
  }, 'isolated workspace profile');
  assert.equal(isolated.notes, '');
  assert.equal(isolated.settings.homeWidgetColumns, 3);
  await action({ type: 'notes', text: 'Only the isolated profile can see this note.' });
  await action({ type: 'workspace:select', id: initialWorkspace });
  assert.equal((await state(shell)).notes, newNote);
  await action({ type: 'window:private' });
  const privateShell = await until(async () => {
    for (const page of browser.app.context().pages().filter((page) => page !== shell && page.url() === chromeUrl)) {
      const snapshot = await state(page).catch(() => null);
      if (snapshot?.private) return page;
    }
    return null;
  }, 'private browser shell');
  const privateState = await state(privateShell);
  assert.equal(privateState.ai, null);
  assert.equal(privateState.notes, '');
  assert.deepEqual(privateState.widgets, []);
  assert.equal((await invoke(privateShell, { ...request, requestId: randomUUID() })).ok, false);
  assert.equal((await invoke(privateShell, { type: 'notes', text: 'private write denied' })).ok, false);
  console.log('PASS optional widget data is isolated by profile and gated in private windows');

  await closeBrowser();
  browser = await launchBrowser(profile);
  const restarted = await state(browser.shell);
  assert.equal(restarted.settings.searchEngine, 'brave');
  assert.equal(restarted.settings.homeWidgetColumns, 2);
  assert.equal(restarted.widgets[0]?.id, 'clock');
  assert.equal(restarted.notes, newNote);
  assert.equal(restarted.ai.enabled, true);
  noAiWorker();
  console.log('PASS browser restart persists Home, search, reordered widgets and opt-in settings without resident AI');
}

try {
  if (process.argv.includes('--seed-legacy')) await seedLegacyProfile();
  else if (process.argv.includes('--verify-legacy')) await verifyLegacyProfile();
  else await verifyHome();
} finally {
  await closeBrowser().catch(() => undefined);
  await fixture.close();
  await removeDisposable(profile);
}
