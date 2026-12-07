// Run in an isolated Windows desktop. The only public requests are explicit Mozilla pair installations.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import { active, chromeUrl, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const output = path.resolve(process.argv[2] ?? 'test-results/remaining-work/translation-pairs');
const executable = process.argv[3] && path.resolve(process.argv[3]);
const allCases = [
  { pair: 'en-sv', title: 'English → Svenska', path: '/article', expected: [/forskare/iu, /mätningar/iu] },
  { pair: 'en-tr', title: 'English → Türkçe', path: '/article', expected: [/araştırmacı/iu, /ölçüm/iu] },
  { pair: 'tr-en', title: 'Türkçe → English', path: '/article-tr', expected: [/yellow bird/iu, /green garden/iu] },
  { pair: 'sv-en', title: 'Svenska → English', path: '/article-sv', expected: [/yellow bird/iu, /green garden/iu] },
];
const cases = process.argv[4] ? allCases.filter(({ pair }) => pair === process.argv[4]) : allCases;
const optionalSmoke = new Set((process.env.SAPIFORTIS_OPTIONAL_TRANSLATION_SMOKE ?? '').split(','));
assert.ok(cases.length, 'Provide a direct translation pair supported by this fixture');
const profile = await disposableDirectory();
const fixture = await fixtureServer({
  '/article-tr': { language: 'tr', title: 'Bahçedeki kuş', text: 'Küçük sarı kuş yeşil bahçede şarkı söylüyor.' },
  '/article-sv': { language: 'sv', title: 'Fågeln i trädgården', text: 'Den lilla gula fågeln sjunger i den gröna trädgården.' },
});
let source;
let child;
let connection;
const evidence = [];

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function packagedShell() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, TEMP: profile, TMP: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SAPIFORTIS_TEST_PROFILE;
  child = spawn(executable, ['--temporary-profile', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`],
    { cwd: path.dirname(executable), env, stdio: 'ignore' });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  await until(async () => {
    const response = await fetch(`${origin}/json/list`, { signal: AbortSignal.timeout(500) }).catch(() => null);
    return response?.ok && (await response.json()).some((page) => page.url === chromeUrl);
  }, 'packaged translation shell', 20000);
  connection = await chromium.connectOverCDP(origin, { timeout: 5000 });
  const shell = connection.contexts().flatMap(context => context.pages()).find(page => page.url() === chromeUrl);
  assert.ok(shell);
  return shell;
}

try {
  await mkdir(output, { recursive: true });
  if (!executable) source = await launchBrowser(profile);
  const shell = executable ? await packagedShell() : source.shell;
  const command = async action => {
    const result = await invoke(shell, action);
    assert.equal(result.ok, true, result.message);
    return result;
  };
  const fresh = await state(shell);
  assert.equal(fresh.ai.enabled, false);
  assert.equal(fresh.translationPairs.length, 24);
  assert.ok(fresh.translationPairs.filter(pair => !['en-tr', 'tr-en', 'en-sv', 'sv-en'].includes(pair.id))
    .every(pair => pair.state === 'not-installed'));
  const incorrect = await invoke(shell, { type: 'translate:install', pair: 'en-sv' });
  assert.equal(incorrect.ok, false, 'pack install is admitted only in Language Manager');
  await command({ type: 'panel', panel: 'languages' });
  const manager = shell.getByRole('region', { name: 'Offline translation', exact: true });
  for (const { pair, title } of cases) {
    const card = manager.getByRole('article', { name: title, exact: true });
    if (!fresh.translationPairs.find(entry => entry.id === pair)?.bundled) {
      await card.getByRole('button', { name: 'Install language pair', exact: true }).click();
    }
    await until(async () => (await state(shell)).translationPairs.some(({ id, state: status }) => id === pair && status === 'installed'), `verified installation for ${pair}`, 90_000);
    await command({ type: 'translate:verify', pair });
    console.log(`PASS real Mozilla acquisition and byte verification for ${pair}`);
  }
  for (const [code, name] of [['de', 'Deutsch'], ['zh', '简体中文']]) if (optionalSmoke.has(code)) {
    await manager.getByRole('article', { name, exact: true }).getByRole('button', { name: 'Download language' }).click();
    await until(async () => (await state(shell)).translationPairs.filter(pair => [`en-${code}`, `${code}-en`].includes(pair.id))
      .every(pair => pair.state === 'installed'), `both ${name} model directions`, 120000);
    console.log(`PASS both ${name} artifacts downloaded in Language Manager`);
  }
  await manager.screenshot({ path: path.join(output, 'installed-pairs.png') });
  await command({ type: 'panel', panel: 'browse' });
  let homeTranslation;
  if (cases.some(({ pair }) => pair === 'en-sv')) {
    const widget = shell.getByRole('region', { name: 'Offline translator', exact: true });
    await widget.getByRole('combobox', { name: 'Translate from' }).selectOption('en');
    await widget.getByRole('combobox', { name: 'Translate into' }).selectOption('sv');
    await widget.getByRole('textbox', { name: 'Text to translate' }).fill('The researchers organize their measurements.');
    await widget.getByRole('button', { name: 'Translate offline', exact: true }).click();
    const translated = widget.locator('output');
    await translated.waitFor({ timeout: 40000 });
    homeTranslation = await translated.innerText();
    assert.match(homeTranslation, /forskare|forskarna/iu);
    assert.match(homeTranslation, /mätningar/iu);
    assert.equal((await state(shell)).ai.enabled, false);
    await widget.screenshot({ path: path.join(output, 'home-translation-en-sv.png') });
  }
  const pivot = [];
  for (const [pair, text, expected] of [
    ['tr-sv', 'Küçük sarı kuş yeşil bahçede şarkı söylüyor.', /fågel/iu],
    ['sv-tr', 'Den lilla gula fågeln sjunger i den gröna trädgården.', /kuş/iu],
    ...(optionalSmoke.has('de') ? [
      ['en-de', 'The little yellow bird sings in the green garden.', /gelbe.*Vogel/iu],
      ['de-en', 'Der kleine gelbe Vogel singt im grünen Garten.', /yellow bird/iu],
      ['de-sv', 'Der kleine gelbe Vogel singt im grünen Garten.', /fågel/iu],
    ] : []),
    ...(optionalSmoke.has('zh') ? [
      ['en-zh', 'The little yellow bird sings in the green garden.', /\p{Script=Han}/u],
      ['zh-en', '一只黄色的小鸟在绿色的花园里唱歌。', /yellow bird/iu],
    ] : []),
  ]) {
    const ready = (await state(shell)).translationPairs.filter(entry => ['en-tr', 'tr-en', 'en-sv', 'sv-en'].includes(entry.id))
      .every(entry => entry.state === 'installed');
    if (!ready) break;
    const translated = await command({ type: 'translate:run', pair, requestId: `pivot-${pair}`, text });
    assert.match(translated.offlineTranslation.text, expected);
    pivot.push({ pair, answer: translated.offlineTranslation.text });
  }
  await command({ type: 'navigate', input: `${fixture.origin}/article` });
  await until(async () => { const tab = active(await state(shell)); return tab?.url === `${fixture.origin}/article` && !tab.loading && !tab.error; }, 'ordinary article');
  await shell.getByRole('button', { name: 'Open AI sidebar', exact: true }).click();
  const sidebar = shell.getByRole('complementary', { name: 'Sapifortis AI' });
  const netlog = path.join(output, 'offline-pair-net-log.json');
  for (const { pair, title, path: articlePath, expected } of cases) {
    const article = `${fixture.origin}${articlePath}`;
    if (active(await state(shell)).url !== article) {
      await command({ type: 'navigate', input: article });
      await until(async () => { const tab = active(await state(shell)); return tab?.url === article && !tab.loading && !tab.error; }, `article for ${pair}`);
      await shell.getByRole('button', { name: 'Open AI sidebar', exact: true }).click();
    }
    const disclosure = sidebar.locator('summary').filter({ hasText: 'Offline page translation' });
    if (!await disclosure.evaluate((element) => element.parentElement.open)) await disclosure.click();
    const invalid = await invoke(shell, { type: 'translate:run', pair, requestId: 'blocked-no-consent', context: false });
    assert.equal(invalid.ok, false);
    const [from, to] = pair.split('-');
    await sidebar.getByRole('combobox', { name: 'Translate from' }).selectOption(from);
    await sidebar.getByRole('combobox', { name: 'Translate into' }).selectOption(to);
    const action = sidebar.getByRole('button', { name: 'Translate offline', exact: true });
    await until(() => action.isDisabled(), `explicit consent initially required for ${pair}`);
    await sidebar.getByRole('checkbox', { name: 'Allow this request to read a page excerpt' }).check();
    if (source) await source.app.evaluate(async ({ netLog }, filename) => netLog.startLogging(filename), netlog);
    try {
      await action.click();
      const translated = sidebar.locator(`[data-offline-pair="${pair}"] .ai-result-text`);
      await translated.waitFor({ timeout: 40000 });
      const result = await translated.innerText();
      for (const phrase of expected) assert.match(result, phrase, `target-language content for ${pair}`);
      assert.equal((await state(shell)).ai.enabled, false);
      assert.equal(active(await state(shell)).url, article);
      await sidebar.screenshot({ path: path.join(output, `${pair}.png`), animations: 'disabled' });
      evidence.push({ pair, title, result, consentTested: true });
    } finally { if (source) await source.app.evaluate(async ({ netLog }) => netLog.stopLogging()); }
    if (source) {
      const parsed = JSON.parse(await readFile(netlog, 'utf8'));
      const urls = [...new Set(parsed.events.flatMap(({ params }) => params && typeof params.url === 'string' && /^https?:/iu.test(params.url) ? [params.url] : []))];
      assert.deepEqual(urls.filter(url => new URL(url).hostname !== '127.0.0.1'), []);
      evidence.at(-1).externalChromiumUrls = [];
    }
  }
  const identity = executable ? { executable, exeSha256: await sha256(executable), asarSha256: await sha256(path.join(path.dirname(executable), 'resources', 'app.asar')) }
    : { sourceMainSha256: await sha256('dist/main/index.cjs') };
  await writeFile(path.join(output, 'readback.json'), JSON.stringify({ ...identity, noLlmRequired: true, sourceNavigationUnchanged: true, homeTranslation, pivot, evidence }, null, 2));
  console.log('PASS dedicated offline page-excerpt translation with the ordinary AI runtime disabled.');
} finally {
  if (source) await source.app.close();
  if (connection) await connection.close().catch(() => {});
  if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await until(() => child.exitCode !== null || child.signalCode !== null, 'isolated candidate exit', 10000); }
  await fixture.close();
  await removeDisposable(profile);
}
