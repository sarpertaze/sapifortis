import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { chromium } from 'playwright';
import { chromeUrl, disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const output = path.resolve(process.argv[2] ?? 'test-results/help-center');
const executable = process.argv[3] && process.argv[3] !== '-' ? path.resolve(process.argv[3]) : undefined;
const nanoFile = process.argv[4] && path.resolve(process.argv[4]);
const nanoHash = '57bbce8f2095939bde118bafbb65279c6e36ee8bcb09ee258f7f5d6a7b8e7f39';
const sha256 = async file => {
  const hash = createHash('sha256');
  for await (const buffer of createReadStream(file)) hash.update(buffer);
  return hash.digest('hex');
};
const tests = [];
const profile = await disposableDirectory();
let browser;
let packaged;
let connection;
try {
  await mkdir(output, { recursive: true });
  if (executable) {
    packaged = await launchPackagedFixture(executable);
    connection = await chromium.connectOverCDP(`http://127.0.0.1:${packaged.port}`, { timeout: 8000 });
  } else {
    browser = await launchBrowser(profile);
  }
  if (nanoFile) {
    assert.equal(await sha256(nanoFile), nanoHash);
    const models = path.join(packaged?.profile ?? profile, 'ai', 'models');
    await mkdir(models, { recursive: true });
    await copyFile(nanoFile, path.join(models, `nano-${nanoHash}.gguf`));
  }
  const shell = browser?.shell ?? connection.contexts().flatMap(context => context.pages()).find(page => page.url() === chromeUrl);
  assert.ok(shell);
  shell.setDefaultTimeout(10000);
  const doAction = async (action, window = shell) => {
    const result = await invoke(window, action);
    assert.equal(result.ok, true, result.message);
    return result;
  };
  const address = shell.locator('.omnibox input');
  const nav = async destination => {
    await address.focus();
    await address.fill(`sapifortis://${destination}`);
    await address.press('Enter');
  };
  const main = shell.locator('main.panel-shell');
  const query = main.getByRole('searchbox');
  const article = main.locator('article.help-article');
  const shot = name => shell.screenshot({ path: path.join(output, name), animations: 'disabled' });
  const changeLanguage = async locale => {
    await doAction({ type: 'panel', panel: 'languages' });
    await doAction({ type: 'language:select', locale });
    await shell.waitForFunction(value => document.documentElement.lang === value, locale);
  };
  const checkArticle = async id => {
    await article.waitFor();
    await until(async () => (await state(shell)).helpTopic === id, id);
    await until(async () => await address.inputValue() === `sapifortis://help/${id}`, 'canonical help address');
    assert.equal(await shell.evaluate(() => document.activeElement.id), 'help-article-title');
  };
  const initial = await state(shell);
  assert.equal(initial.ai.enabled, false);
  assert.equal(initial.research.mode, 'offline');
  await changeLanguage('en-US');
  await doAction({ type: 'ai:settings', patch: { enabled: false, onboarded: true } });
  await doAction({ type: 'panel', panel: 'browse' });
  const session = await shell.context().newCDPSession(shell);
  const outbound = [];
  await session.send('Network.enable');
  session.on('Network.requestWillBeSent', ({ request }) => {
    if (/^https?:/i.test(request.url)) outbound.push(new URL(request.url).origin);
  });
  await session.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await shell.waitForFunction(() => !navigator.onLine);
  await shell.getByRole('button', { name: 'Browser menu', exact: true }).click();
  await shell.getByRole('menuitem', { name: 'Help Center', exact: true }).click();
  await query.waitFor();
  assert.equal(await shell.evaluate(() => document.activeElement.id), 'help-query');
  assert.match(await main.ariaSnapshot(), /searchbox "Search help"/u);

  await query.fill('HTTP 406');
  await main.getByRole('combobox', { name: 'Category' }).selectOption('translation');
  await query.focus();
  await shell.keyboard.press('Tab');
  assert.equal(await shell.evaluate(() => document.activeElement.textContent), 'Clear search');
  await shell.keyboard.press('Tab');
  assert.equal(await shell.evaluate(() => document.activeElement.tagName), 'SELECT');
  await shell.keyboard.press('Tab');
  assert.equal(await shell.evaluate(() => document.activeElement.id), 'help-result-translation-download');
  assert.equal(await shell.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid');
  await shell.keyboard.press('Enter');
  await checkArticle('translation-download');
  await main.getByRole('button', { name: 'Back to help topics', exact: true }).click();
  await query.waitFor();
  assert.equal(await query.inputValue(), 'HTTP 406');
  assert.equal(await main.getByRole('combobox', { name: 'Category' }).inputValue(), 'translation');
  assert.equal(await shell.evaluate(() => document.activeElement.id), 'help-result-translation-download');
  await query.fill('qzxjhk27mmpp');
  await main.getByRole('status').filter({ hasText: 'No topics found' }).waitFor();
  await nav('help/unknown-topic');
  await main.getByText('This help topic could not be found.', { exact: false }).waitFor();
  await query.waitFor();
  await nav('help/keyboard-shortcuts');
  await checkArticle('keyboard-shortcuts');
  await main.getByText('Ctrl+Shift+T', { exact: true }).waitFor();
  assert.equal((await state(shell)).ai.enabled, false);
  assert.deepEqual(outbound, []);
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await session.detach();
  tests.push('menu, direct address, fallback, category, search, keyboard focus, shortcut and back navigation');
  tests.push('first Help Center launch with Chromium offline and AI off; zero HTTP/S requests from the help surface');

  await doAction({ type: 'panel', panel: 'browse' });
  await shell.getByRole('button', { name: 'Terminal OS', exact: true }).click();
  const terminal = shell.getByRole('textbox', { name: 'Browser command or search' });
  await terminal.fill('help');
  await terminal.press('Enter');
  await checkArticle('browser-commands');
  await main.locator('code').filter({ hasText: /search <query>/ }).waitFor();
  await doAction({ type: 'panel', panel: 'browse' });
  // Home remembers the last mode while the Terminal toggle is available.
  if (!(await terminal.isVisible())) await shell.getByRole('button', { name: 'Terminal OS', exact: true }).click();
  await shell.locator('.terminal-hint').getByRole('button', { name: 'Browser commands', exact: true }).click();
  await checkArticle('browser-commands');
  tests.push('Terminal OS help command and direct reference button');

  await nav('settings/ai');
  const internet = main.locator('[aria-labelledby=ai-internet-heading]');
  const before = await state(shell);
  await internet.getByRole('button', { name: 'Help Center', exact: true }).click();
  await checkArticle('web-offline');
  await article.getByRole('button', { name: 'Open Internet access', exact: true }).click();
  await until(async () => (await state(shell)).panel === 'ai', 'AI Internet access target');
  assert.equal(await shell.evaluate(() => document.activeElement.id), 'ai-internet-heading');
  const after = await state(shell);
  assert.deepEqual(after.research, before.research);
  assert.deepEqual(after.settings, before.settings);
  assert.equal(after.ai.enabled, before.ai.enabled);
  assert.equal(after.ai.preferred, before.ai.preferred);
  assert.deepEqual(after.translationPairs, before.translationPairs);
  assert.equal((await invoke(shell, { type: 'help:target', target: 'models' })).ok, false);
  for (const [destination, topic, scope] of [
    ['ai/models', 'model-hub', main], ['settings/languages', 'offline-translation', main.locator('#offline-translation-pairs').locator('..')],
    ['extensions', 'extension-compatibility', main], ['downloads', 'download-center', main],
  ]) {
    await nav(destination);
    await scope.getByRole('button', { name: 'Help Center', exact: true }).first().click();
    await checkArticle(topic);
  }
  assert.equal((await invoke(shell, { type: 'help:target', target: 'https://example.invalid/' })).ok, false);
  tests.push('AI Offline, Model Hub, Translation, Extension Hub and Download Center context; focused target; unchanged preferences');

  await nav('ai/models');
  const downloadable = [
    ...(!nanoFile ? [['Nano AI', 'google/gemma-3-270m-it', 'gemma-3-270m-it-Q4_K_M.gguf', 253114880]] : []),
    ['Light AI', 'Qwen/Qwen3.5-0.8B', 'Qwen3.5-0.8B-Q4_K_M.gguf', 532517120],
    ['Medium AI', 'Qwen/Qwen3.5-2B', 'Qwen_Qwen3.5-2B-Q5_K_S.gguf', 1489112160],
  ];
  for (const [label, upstream, file, sizeBytes] of downloadable) {
    const card = main.locator('article.ai-model').filter({ hasText: upstream });
    await card.getByText(label, { exact: true }).waitFor();
    assert.match(await card.innerText(), /Not installed/u);
    await card.getByRole('button', { name: 'Download model', exact: true }).click();
    const consent = shell.getByRole('dialog', { name: 'Download this model?' });
    await consent.getByText(file, { exact: true }).waitFor();
    assert.equal((await state(shell)).ai.models.find(model => model.upstream === upstream)?.sizeBytes, sizeBytes);
    await consent.getByRole('button', { name: 'Cancel', exact: true }).click();
    await consent.waitFor({ state: 'hidden' });
    assert.match(await card.innerText(), /Not installed/u);
  }
  tests.push('Model Hub lists current models without weights and requires confirmation before downloading');

  if (browser) {
    await nav('settings/languages');
    const german = main.getByRole('article', { name: 'Deutsch', exact: true });
    await german.getByRole('button', { name: 'Download language', exact: true }).waitFor();
    // Inject the controlled failure on just this disposable shell. The normal IPC
    // handler resumes before following the resulting help link.
    const injectFailure = enable => browser.app.evaluate(({ webContents }, { enable, chromeUrl }) => {
      const contents = webContents.getAllWebContents().find(view => view.getURL() === chromeUrl);
      const channel = 'sapifortis:action';
      if (!enable) return contents.ipc.removeHandler(channel);
      contents.ipc.handle(channel, (_event, action) => {
        if (action.type !== 'translate:install' || action.pair !== 'en-de') throw new Error('Unexpected fixture action');
        return { ok: false, message: 'The distributor returned HTTP 406.', translationDownloadError: 'HTTP 406' };
      });
    }, { enable, chromeUrl });
    const translationHelp = german.getByRole('button', { name: 'Help with HTTP 406', exact: true });
    await injectFailure(true);
    try {
      await german.getByRole('button', { name: 'Download language', exact: true }).click();
      await translationHelp.waitFor();
    } finally { await injectFailure(false); }
    await translationHelp.click();
    await checkArticle('translation-download');
    assert.equal((await state(shell)).translationPairs.find(pair => pair.id === 'en-de').state, 'not-installed');
    tests.push('controlled HTTP 406 failure exposes the matching article without installing a language');
  }

  const langNames = { 'en-US': 'Help Center', tr: 'Yardım Merkezi', sv: 'Hjälpcenter' };
  for (const [locale, searchTerm, theme] of [['en-US', 'HTTP 406', 'midnight'], ['tr', 'çeviri dili indir', 'nordic'], ['sv', 'aktivera webbsökning', 'matrix']]) {
    await changeLanguage(locale);
    await doAction({ type: 'settings', patch: { theme } });
    await nav('help');
    await query.waitFor();
    await main.getByRole('heading', { name: langNames[locale], exact: true, level: 1 }).waitFor();
    assert.equal(await main.locator('.help-center').getAttribute('lang'), locale === 'en-US' ? 'en' : locale);
    await shot(`${theme}-${locale}-landing.png`);
    const popular = main.locator('#help-popular-first-search');
    await popular.click();
    await checkArticle('first-search');
    await article.getByRole('button', { name: /Customize Home|Ana sayfayı özelleştir|Anpassa startsidan/u }).click();
    await until(async () => (await state(shell)).panel === 'settings', 'home target');
    assert.equal(await shell.evaluate(() => document.activeElement.id), 'home-settings');
    await nav('help');
    await query.fill(searchTerm);
    await main.locator(locale === 'sv' ? '#help-result-web-offline' : '#help-result-translation-download').click();
    await checkArticle(locale === 'sv' ? 'web-offline' : 'translation-download');
    await shot(`${theme}-${locale}-article.png`);
  }
  if (executable) {
    await changeLanguage('ar');
    await nav('help/first-search');
    await checkArticle('first-search');
    assert.equal(await article.locator('..').getAttribute('lang'), 'en');
  }
  await changeLanguage('en-US');
  const size = { width: 800, height: 535 };
  const viewport = await shell.context().newCDPSession(shell);
  await viewport.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
  await shell.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of ['silicon', 'adaptive']) {
    await doAction({ type: 'settings', patch: { theme, uiScale: 150, motion: 'reduced' } });
    await nav('help/browser-commands');
    await checkArticle('browser-commands');
    const dimensions = await main.evaluate(node => ({
      visible: node.clientWidth, scroll: node.scrollWidth, viewport: innerWidth,
      motion: matchMedia('(prefers-reduced-motion: reduce)').matches, animation: getComputedStyle(node.querySelector('.help-article')).animationName,
    }));
    assert.equal(dimensions.viewport, size.width);
    assert.ok(dimensions.scroll <= dimensions.visible + 1, JSON.stringify(dimensions));
    assert.equal(dimensions.motion, true);
    assert.equal(dimensions.animation, 'none');
    await shot(`${theme}-en-US-narrow-150.png`);
  }
  await viewport.send('Emulation.clearDeviceMetricsOverride');
  await viewport.detach();
  await doAction({ type: 'settings', patch: { theme: 'midnight', uiScale: 100, motion: 'system' } });
  tests.push('EN/TR/SV starting article, help destination and troubleshooting article; five themes; narrow view, 150% scale and reduced motion');

  await nav('help');
  await query.fill('fixture regular search text');
  const defaultWorkspace = (await state(shell)).workspaceId;
  await doAction({ type: 'workspace:create', name: 'Help test separate profile', isolated: true });
  const isolated = await state(shell);
  assert.notEqual(isolated.workspaceId, defaultWorkspace);
  assert.equal(isolated.workspaces.find(value => value.id === isolated.workspaceId).isolated, true);
  await nav('help');
  await query.waitFor();
  assert.equal(await query.inputValue(), '');
  await query.fill('local isolated text');
  await doAction({ type: 'workspace:select', id: defaultWorkspace });
  await nav('help');
  await query.waitFor();
  assert.equal(await query.inputValue(), '');
  await doAction({ type: 'window:private' });
  const privateShell = await until(async () => {
    for (const page of shell.context().pages()) {
      if (page !== shell && page.url() === chromeUrl && (await state(page).catch(() => null))?.private) return page;
    }
  }, 'isolated private shell', 12000);
  await doAction({ type: 'help:open', topic: 'display-language' }, privateShell);
  const privateArticle = privateShell.locator('.help-article');
  await privateArticle.getByRole('heading', { name: 'Change the browser display language', exact: true }).waitFor();
  assert.equal(await privateArticle.getByRole('button', { name: 'Open Language Manager', exact: true }).count(), 0);
  assert.equal((await invoke(privateShell, { type: 'help:target', target: 'languages' })).ok, false);
  await doAction({ type: 'help:open' }, privateShell);
  const privateQuery = privateShell.getByRole('searchbox', { name: 'Search help', exact: true });
  await privateQuery.waitFor();
  assert.equal(await privateQuery.inputValue(), '');
  await privateQuery.fill('Ctrl+Shift+T');
  await privateShell.locator('#help-result-keyboard-shortcuts').click();
  await privateShell.getByRole('heading', { name: 'Keyboard shortcuts', exact: true, level: 2 }).waitFor();
  assert.equal(await query.inputValue(), '');
  tests.push('isolated workspace and private query separation; restricted private target; private local search');

  if (nanoFile) {
    await doAction({ type: 'panel', panel: 'ai-models' });
    await doAction({ type: 'ai:modelsRefresh' });
    await until(async () => (await state(shell)).ai.models.find(model => model.id === 'nano')?.state === 'installed', 'verified Nano fixture', 30000);
    await doAction({ type: 'ai:settings', patch: { enabled: true } });
    await doAction({ type: 'ai:component', task: 'control', enabled: true });
    await doAction({ type: 'panel', panel: 'browse' });
    const requestId = randomUUID();
    const result = await doAction({ type: 'ai:run', requestId, task: 'control', model: 'nano', prompt: 'Tarayıcı dilini nereden değiştiririm?' });
    assert.ok(result.ai?.suggestion, 'Nano shows a bounded suggestion');
    assert.equal((await state(shell)).panel, 'browse');
    assert.equal((await invoke(shell, { type: 'ai:apply', requestId: randomUUID() })).ok, false);
    await doAction({ type: 'ai:apply', requestId });
    await checkArticle('display-language');
    assert.equal((await invoke(shell, { type: 'ai:apply', requestId })).ok, false);
    await doAction({ type: 'panel', panel: 'browse' });
    await shell.getByRole('button', { name: 'Open AI sidebar', exact: true }).click();
    const sidebar = shell.getByRole('complementary', { name: 'Sapifortis AI' });
    const task = sidebar.getByRole('combobox', { name: 'AI task', exact: true });
    if (await task.isVisible()) await task.selectOption('control');
    const prompt = sidebar.getByRole('textbox', { name: 'Ask for help with the browser', exact: true });
    await prompt.fill('Where are downloads?');
    await prompt.press('Enter');
    const apply = sidebar.getByRole('button', { name: 'Apply action', exact: true });
    await apply.waitFor();
    assert.equal((await state(shell)).panel, 'browse');
    await apply.click();
    await checkArticle('download-center');
    tests.push('verified Nano fixture, help recommendations, rejected unrelated approval and visible one-use Apply');
  }
  let identity = { development: true };
  if (executable) {
    const archive = path.join(path.dirname(executable), 'resources', 'app.asar');
    const manifest = JSON.parse(await readFile(path.join(path.dirname(executable), '..', 'distribution-manifest.json'), 'utf8'));
    assert.equal(manifest.profile, 'full');
    assert.equal(manifest.productVersion, initial.version);
    assert.ok(['en-US', 'tr', 'sv'].every(locale => manifest.displayLocales.includes(locale)));
    const helpEntry = listPackage(archive).map(name => name.replaceAll('\\', '/').replace(/^\//u, ''))
      .find(name => /^dist\/shell\/assets\/center-[\w-]+\.js$/u.test(name));
    assert.ok(helpEntry, 'A separately bundled help catalog must be present in app.asar');
    const copy = extractFile(archive, path.normalize(helpEntry)).toString('utf8');
    for (const title of ['Open a website or search from Home', 'Ana sayfadan site aç veya internette ara', 'aktivera webbsökning']) {
      assert.ok(copy.includes(title), title);
    }
    identity = { executable, executableSha256: await sha256(executable), archiveSha256: await sha256(archive), helpEntry };
    assert.equal(identity.executableSha256, manifest.files['win-unpacked/Sapifortis.exe'].sha256);
    assert.equal(identity.archiveSha256, manifest.files['win-unpacked/resources/app.asar'].sha256);
    tests.push('Full package identity, ASAR catalog and three complete locale routes');
  }
  await writeFile(path.join(output, 'readback.json'), JSON.stringify({
    ...identity, version: initial.version, chromium: initial.chromiumVersion, profile: 'disposable', tests, nanoTested: Boolean(nanoFile),
  }, null, 2) + '\n');
  for (const test of tests) console.log('PASS ' + test);
} finally {
  await packaged?.close();
  await connection?.close().catch(() => {});
  await browser?.app.close();
  await removeDisposable(profile);
}
