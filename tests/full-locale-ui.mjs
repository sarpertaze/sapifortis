import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import { chromeUrl, disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';

if (!process.argv[2]) throw new Error('Pass the Full Standalone win-unpacked Sapifortis.exe path.');
const executable = path.resolve(process.argv[2]);
const archive = path.join(path.dirname(executable), 'resources', 'app.asar');
const out = path.resolve(process.argv[3] ?? 'test-results/full-locale-ui');
const homeMenuLabels = [
  'New tab', 'New window', 'New private window', 'Tabs', 'Workspaces', 'Bookmarks', 'History', 'Download Center',
  'Reader Mode', 'PDF Studio', 'Privacy Shield', 'Extension Hub', 'Resource Monitor', 'Use vertical tabs',
  'Model Hub', 'Language Manager', 'Settings', 'Help Center',
];
const sha256 = async (filename) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
};
const [exeHash, asarHash] = await Promise.all([sha256(executable), sha256(archive)]);
await mkdir(out, { recursive: true });
const probe = createServer();
await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const temp = await disposableDirectory();
const env = { ...process.env, TMP: temp, TEMP: temp };
delete env.ELECTRON_RUN_AS_NODE;
delete env.SAPIFORTIS_TEST_PROFILE;
const child = spawn(executable, ['--temporary-profile', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`], { cwd: path.dirname(executable), env, stdio: 'ignore' });
let connection;
try {
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  await until(async () => {
    const response = await fetch(`${origin}/json/list`, { signal: AbortSignal.timeout(500) }).catch(() => null);
    return response?.ok && (await response.json()).some((page) => page.url === chromeUrl);
  }, 'isolated packaged Chromium debug fixture', 16000);
  connection = await chromium.connectOverCDP(origin, { timeout: 5000 });
  const shell = connection.contexts().flatMap((context) => context.pages()).find((page) => page.url() === chromeUrl);
  assert.ok(shell);
  const read = () => shell.evaluate(() => window.sapifortis.getState());
  const full = await until(async () => {
    const snapshot = await read();
    return snapshot.languages.packs.filter((pack) => pack.verified).length === 10 && snapshot;
  }, 'all ten verified Full locale dictionaries');
  assert.equal(full.ai.enabled, false);
  assert.equal(full.research.mode, 'offline');
  const address = shell.locator('.omnibox input').first();
  await address.fill('sapifortis://settings/languages');
  await address.press('Enter');
  await until(async () => (await read()).panel === 'languages', 'Language Manager');
  const choice = shell.getByRole('main').locator('select').first();
  const report = [];
  for (const pack of full.languages.packs) {
    await choice.selectOption(pack.id);
    await until(async () => (await shell.locator('html').getAttribute('lang')) === pack.id, `rendered ${pack.id}`);
    const snapshot = await read();
    const heading = await shell.getByRole('main').getByRole('heading', { level: 1 }).innerText();
    const direction = await shell.locator('html').getAttribute('dir');
    const addressDirection = await address.evaluate((element) => getComputedStyle(element).direction);
    assert.equal(snapshot.languages.displayLocale, pack.id);
    assert.equal(direction, pack.id === 'ar' ? 'rtl' : 'ltr');
    assert.equal(addressDirection, 'ltr');
    assert.equal(snapshot.settings.siteLanguage, full.settings.siteLanguage);
    assert.deepEqual(snapshot.settings.spellcheckLanguages, full.settings.spellcheckLanguages);
    assert.equal(snapshot.ai.responseLanguage, full.ai.responseLanguage);
    if (pack.id === 'ar') assert.match(heading, /إدارة اللغات/u);
    assert.ok(await shell.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
    let menuLabels;
    if (pack.source === 'bundled') {
      const { strings } = JSON.parse(await readFile(new URL(`../assets/languages/${pack.id}.json`, import.meta.url), 'utf8'));
      const menuName = strings['Browser menu'];
      const expected = homeMenuLabels.map(label => strings[label] ?? (label === 'Help Center' ? label : undefined));
      assert.ok(menuName && expected.every(Boolean), `${pack.id} has untranslated main menu keys`);
      const menuButton = shell.getByRole('button', { name: menuName, exact: true });
      await menuButton.click();
      const menu = shell.getByRole('menu', { name: menuName, exact: true });
      await menu.waitFor();
      menuLabels = (await menu.getByRole('menuitem').allTextContents()).map(text => text.trim());
      assert.deepEqual(menuLabels, expected);
      if (pack.id === 'zh-CN') await menu.screenshot({ path: path.join(out, 'chinese-full-browser-menu.png'), animations: 'disabled' });
      await shell.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
    }
    report.push({ locale: pack.id, source: pack.source, packBytes: pack.bytes, translatedKeys: pack.translatedKeys, heading, direction, addressDirection, menuLabels });
    if (pack.id === 'ar') {
      const example = 'https://example.com/مسار?lang=ar';
      await address.fill(example);
      assert.equal(await address.inputValue(), example);
      assert.equal(await address.evaluate((element) => getComputedStyle(element).direction), 'ltr');
      await shell.screenshot({ path: path.join(out, 'arabic-full-language-manager.png'), animations: 'disabled' });
      await address.press('Escape');
    }
  }
  await writeFile(path.join(out, 'locale-readback.json'), JSON.stringify({ executable, exeSha256: exeHash, asarSha256: asarHash, version: full.version, chromium: full.chromiumVersion, aiOff: true, researchOffline: true, locales: report }, null, 2));
  console.log('PASS Full candidate, ten verified bundled locales; language preference independence; Arabic RTL shell and LTR omnibox.');
} finally {
  if (connection) await connection.close().catch(() => {});
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await until(() => child.exitCode !== null || child.signalCode !== null, 'disposable package exit', 10000);
  }
  await removeDisposable(temp);
}
