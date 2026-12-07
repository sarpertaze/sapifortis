import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { disposableDirectory, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const mode = process.argv[2];
assert.ok(['baseline', 'candidate'].includes(mode), 'Use node tests/sade-settings.e2e.mjs baseline|candidate.');
const profile = await disposableDirectory();
const vault = path.join(profile, 'vault.sqlite');
const section = path.join('evidence', 'sade-20261206');
const fixture = path.join('test-results', 'sade-baseline-vault.sqlite');
let browser;

async function closeBrowser() {
  if (!browser) return;
  const { app } = browser;
  browser = undefined;
  const child = app.process();
  if (child.exitCode !== null || child.signalCode !== null) return;
  await app.evaluate(({ app: electron }) => { setImmediate(() => electron.quit()); });
  await until(() => child.exitCode !== null || child.signalCode !== null, 'fixture browser exit');
}

async function action(command) {
  const result = await invoke(browser.shell, command);
  assert.equal(result.ok, true, result.message ?? command.type);
}

function updateFixturePreferences(patch) {
  const db = new DatabaseSync(vault);
  try {
    const { snapshot } = db.prepare("SELECT snapshot FROM vault_snapshot WHERE kind = 'live'").get();
    const data = JSON.parse(snapshot);
    data.settings = { ...data.settings, ...patch };
    db.prepare("UPDATE vault_snapshot SET snapshot = ? WHERE kind = 'live'").run(JSON.stringify(data));
  } finally { db.close(); }
}

try {
  if (mode === 'baseline') {
    browser = await launchBrowser(profile);
    assert.equal(Object.hasOwn((await state(browser.shell)).settings, 'downloadEngine'), false);
    await action({ type: 'settings', patch: { searchEngine: 'bing', backgroundOpacity: 21 } });
    await closeBrowser();
    await mkdir(path.dirname(fixture), { recursive: true });
    await copyFile(vault, fixture);
    console.log('PASS pre-SADE browser wrote the disposable migration vault.');
  } else {
    await copyFile(fixture, vault);
    browser = await launchBrowser(profile);
    const getSettings = async () => (await state(browser.shell)).settings;
    const loaded = await getSettings();
    assert.equal(loaded.searchEngine, 'bing');
    assert.equal(loaded.backgroundOpacity, 21);
    assert.equal(loaded.downloadEngine, 'sade');
    assert.equal(loaded.downloadLimitKiB, 0);
    await action({ type: 'panel', panel: 'settings' });
    const select = browser.shell.getByRole('combobox', { name: 'Download engine', exact: true });
    await select.waitFor();
    assert.deepEqual(await select.locator('option').allTextContents(), ['Sapifortis Adaptive Download Engine (SADE)', 'Legacy Download Engine']);
    assert.equal(await select.inputValue(), 'sade');
    const limit = browser.shell.getByRole('checkbox', { name: 'Limit download speed' });
    assert.equal(await limit.isChecked(), false);
    await mkdir(section, { recursive: true });
    await select.scrollIntoViewIfNeeded();
    await browser.shell.screenshot({ path: path.join(section, 'settings-default.png'), animations: 'disabled' });
    await limit.check();
    const speed = browser.shell.getByRole('spinbutton', { name: 'Limit in KiB/s' });
    await speed.fill('512');
    await browser.shell.getByRole('button', { name: 'Apply speed limit' }).click();
    await until(async () => (await getSettings()).downloadLimitKiB === 512, 'configured speed limit');
    await select.focus();
    await select.press('End');
    await select.press('Enter');
    await until(async () => (await getSettings()).downloadEngine === 'legacy', 'keyboard-selected Legacy engine');

    for (const [language, engineName, limitName] of [
      ['tr', 'İndirme motoru', 'İndirme hızını sınırla'],
      ['sv', 'Hämtningsmotor', 'Begränsa hämtningshastigheten'],
    ]) {
      await action({ type: 'settings', patch: { language } });
      const localized = browser.shell.getByRole('combobox', { name: engineName, exact: true });
      await localized.waitFor();
      assert.equal(await localized.inputValue(), 'legacy');
      assert.equal(await browser.shell.getByRole('checkbox', { name: limitName }).isChecked(), true);
      await localized.scrollIntoViewIfNeeded();
      await browser.shell.screenshot({ path: path.join(section, `settings-${language}.png`), animations: 'disabled' });
    }
    const dimensions = await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getSize());
    await browser.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(800, 535));
    await browser.shell.waitForFunction(() => window.innerWidth <= 805);
    const narrowLimit = browser.shell.getByRole('spinbutton', { name: 'Gräns i KiB/s', exact: true });
    await narrowLimit.scrollIntoViewIfNeeded();
    const fieldBounds = await narrowLimit.boundingBox();
    const viewportWidth = await browser.shell.evaluate(() => window.innerWidth);
    assert.ok(fieldBounds?.width > 0 && fieldBounds.x + fieldBounds.width <= viewportWidth);
    assert.ok(await browser.shell.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
    await browser.shell.screenshot({ path: path.join(section, 'settings-narrow-sv.png'), animations: 'disabled' });
    await browser.app.evaluate(({ BaseWindow }, size) => BaseWindow.getAllWindows()[0].setSize(...size), dimensions);
    await closeBrowser();
    browser = await launchBrowser(profile);
    assert.equal((await getSettings()).downloadEngine, 'legacy');
    assert.equal((await getSettings()).downloadLimitKiB, 512);
    assert.equal((await getSettings()).language, 'sv');
    await closeBrowser();
    updateFixturePreferences({ downloadEngine: 'unknown-route', downloadLimitKiB: -640 });
    browser = await launchBrowser(profile);
    assert.equal((await getSettings()).downloadEngine, 'sade');
    assert.equal((await getSettings()).downloadLimitKiB, 0);
    assert.equal((await getSettings()).searchEngine, 'bing');
    console.log('PASS old and malformed profile migration, speed default off, setting persistence, keyboard selection, EN/TR/SV controls and narrow viewport.');
  }
} finally {
  await closeBrowser();
  await removeDisposable(profile);
}
