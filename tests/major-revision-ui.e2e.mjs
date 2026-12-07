import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { active, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const evidence = 'test-results/major-revision-ui';
await mkdir(evidence, { recursive: true });
const profile = await disposableDirectory();
const fixture = await fixtureServer();
let browser;

try {
  browser = await launchBrowser(profile);
  const { shell } = browser;
  const snapshot = await state(shell);
  assert.equal(snapshot.version, '1.0.0');
  assert.equal(snapshot.ai.enabled, false);
  assert.equal(snapshot.research.mode, 'offline');
  const denied = await invoke(shell, { type: 'ai:run', requestId: '7d2ff446-f911-46ae-9175-b5d14055e321', task: 'research', prompt: 'Controlled research request', web: { explicit: true, depth: 'quick', approvedUrl: `${fixture.origin}/forbidden-research` } });
  assert.equal(denied.ok, false);
  assert.equal(fixture.requests.length, 0);
  assert.ok(snapshot.ai.models.every((model) => !['downloading', 'loading', 'active', 'running'].includes(model.state)));
  const shot = (name) => shell.screenshot({ path: path.join(evidence, `${name}.png`), animations: 'disabled' });
  const address = shell.locator('.omnibox input').first();
  const go = async (url, panel) => {
    await address.fill(url);
    await address.press('Enter');
    await until(async () => (await state(shell)).panel === panel, panel);
  };

  const dismiss = shell.getByRole('button', { name: /Continue without AI|Yapay zekâ olmadan devam et|Fortsätt utan AI/i }).first();
  await dismiss.waitFor();
  await shot('offline-welcome');
  await shell.getByRole('button', { name: /Set up Sapifortis|Sapifortis’i ayarla|Konfigurera Sapifortis/i }).click();
  const setup = shell.locator('.ai-onboarding').first();
  const setupLanguage = setup.locator('select').first();
  const suggested = snapshot.languages.suggestedLocale;
  const other = suggested === 'tr' ? 'sv' : 'tr';
  await setupLanguage.selectOption(other);
  await until(async () => (await state(shell)).languages.displayLocale === other, 'explicit setup language holds');
  const suggestion = setup.getByRole('button', { name: /Windows/ });
  await suggestion.waitFor();
  await shot('windows-language-suggestion');
  await suggestion.click();
  await until(async () => (await state(shell)).languages.displayLocale === suggested, 'Windows suggestion applied only after click');
  if (suggested !== 'en-US') await setupLanguage.selectOption('en-US');
  await dismiss.click();
  await until(async () => (await state(shell)).ai.onboarded, 'nonblocking setup dismissal');
  assert.equal((await state(shell)).settings.homeShowWidgets, false);
  const calculator = shell.getByRole('main', { name: 'Sapifortis Home' }).getByRole('region', { name: 'Calculator', exact: true });
  await calculator.getByRole('textbox').fill('(12 + 6) / 3');
  await calculator.getByRole('button', { name: 'Calculate', exact: true }).click();
  await calculator.locator('output bdi').waitFor();
  assert.equal(await calculator.locator('output bdi').innerText(), '6');
  await shell.getByRole('region', { name: 'Clock and date', exact: true }).locator('time').waitFor();
  const translator = shell.getByRole('region', { name: 'Offline translator', exact: true });
  await translator.getByRole('combobox', { name: 'Translate from' }).or(translator.getByRole('button', { name: 'Manage offline language pairs' })).waitFor();
  await shell.getByRole('region', { name: 'Add widget', exact: true }).getByRole('button', { name: 'Open Chrome Web Store' }).waitFor();
  await shot('homepage-calculator');
  await go('sapifortis://ai/models', 'ai-models');
  await shell.getByRole('heading', { name: 'Model Hub', exact: true }).waitFor();
  for (const tier of ['Nano AI', 'Light AI', 'Medium AI', 'Pro AI']) await shell.getByText(tier, { exact: true }).waitFor();
  await shot('english-model-hub');
  const nano = shell.locator('.ai-model').filter({ has: shell.getByText('Nano AI', { exact: true }) });
  await nano.getByRole('button', { name: 'Download model', exact: true }).click();
  const consent = shell.getByRole('dialog', { name: 'Download this model?' });
  await consent.getByText('Gemma Terms of Use', { exact: true }).waitFor();
  assert.equal((await state(shell)).ai.models.find(({ id }) => id === 'nano').state, 'not-installed');
  await shot('model-download-consent');
  await consent.getByRole('button', { name: 'Cancel', exact: true }).click();
  await consent.waitFor({ state: 'hidden' });
  assert.equal((await state(shell)).ai.models.find(({ id }) => id === 'nano').state, 'not-installed');
  await shell.getByRole('button', { name: 'Local Models', exact: true }).click();
  await shell.getByRole('button', { name: 'Import local GGUF', exact: true }).waitFor();

  await go('sapifortis://settings/languages', 'languages');
  const language = shell.getByRole('main').locator('select').first();
  await language.selectOption('tr');
  await shell.getByRole('heading', { name: 'Dil Yöneticisi', exact: true }).waitFor();
  assert.equal(await shell.locator('html').getAttribute('lang'), 'tr');
  assert.equal((await state(shell)).settings.siteLanguage, snapshot.settings.siteLanguage);
  assert.deepEqual((await state(shell)).settings.spellcheckLanguages, snapshot.settings.spellcheckLanguages);
  await shot('turkish-language-manager');

  await language.selectOption('sv');
  await shell.getByRole('heading', { name: 'Språkhanteraren', exact: true }).waitFor();
  assert.equal(await shell.locator('html').getAttribute('lang'), 'sv');
  await shot('swedish-language-manager');
  await language.selectOption('en-US');
  await shell.getByRole('heading', { name: 'Language Manager', exact: true }).waitFor();

  await go('sapifortis://settings/ai', 'ai');
  await shell.getByRole('heading', { name: 'Internet access', exact: true }).waitFor();
  await shot('english-ai-settings');
  const permission = shell.locator('[aria-labelledby="ai-internet-heading"] select').first();
  await permission.selectOption('manual');
  await until(async () => (await state(shell)).research.mode === 'manual', 'manual permission readback');
  const internet = shell.locator('[aria-labelledby="ai-internet-heading"]');
  const provider = internet.locator('select').nth(1);
  assert.equal((await state(shell)).research.provider, 'wikipedia');
  await provider.selectOption('freeserp');
  await until(async () => (await state(shell)).research.provider === 'freeserp', 'explicit FreeSerp preference');
  await provider.selectOption('searxng');
  assert.equal((await state(shell)).research.provider, 'freeserp');
  await internet.locator('input[type=url]').fill('https://search.safefixture.org/search');
  await internet.getByRole('button', { name: 'Save', exact: true }).click();
  await until(async () => (await state(shell)).research.endpoint === 'https://search.safefixture.org/search', 'custom catalog saved atomically in Manual Web');
  await provider.selectOption('wikipedia');
  await until(async () => (await state(shell)).research.provider === 'wikipedia', 'built-in provider restored');
  await permission.selectOption('offline');
  await until(async () => (await state(shell)).research.mode === 'offline', 'offline permission readback');
  assert.equal(await shell.getByRole('region', { name: 'Calculator', exact: true }).count(), 0);

  await address.fill(`${fixture.origin}/article`);
  await address.press('Enter');
  await until(async () => {
    const tab = active(await state(shell));
    return tab?.url === `${fixture.origin}/article` && !tab.loading && !tab.error;
  }, 'ordinary browsing after offline setup');
  const untrusted = await until(() => browser.app.context().pages().find((page) => page.url() === `${fixture.origin}/article`), 'isolated site page');
  assert.equal(await untrusted.evaluate(() => typeof window.sapifortis), 'undefined');
  assert.ok(!fixture.requests.some((request) => request.url === '/forbidden-research'));
  assert.equal((await state(shell)).ai.enabled, false);
  console.log('PASS v1.0.0 offline first run, internal destinations, four official tiers, Turkish and Swedish display, independent preferences, research mode readback and local page navigation.');

  await browser.app.close();
  browser = undefined;
  const vaultPath = path.join(profile, 'vault.sqlite');
  const database = new DatabaseSync(vaultPath);
  try {
    const saved = JSON.parse(database.prepare("SELECT snapshot FROM vault_snapshot WHERE kind = 'live'").get().snapshot);
    saved.settings = { ...saved.settings, displayLocale: 'ar', language: 'en' };
    database.prepare("UPDATE vault_snapshot SET snapshot = ? WHERE kind = 'live'").run(JSON.stringify(saved));
  } finally { database.close(); }
  browser = await launchBrowser(profile);
  const fallback = await state(browser.shell);
  assert.ok(!fallback.languages.packs.find(({ id }) => id === 'ar')?.verified);
  assert.equal(fallback.languages.displayLocale, 'en-US');
  await browser.shell.waitForFunction(() => document.documentElement.lang === 'en-US' && document.documentElement.dir === 'ltr');
  assert.equal(fallback.settings.siteLanguage, snapshot.settings.siteLanguage);
  assert.deepEqual(fallback.settings.spellcheckLanguages, snapshot.settings.spellcheckLanguages);
  const readback = new DatabaseSync(vaultPath, { readOnly: true });
  try {
    const retained = JSON.parse(readback.prepare("SELECT snapshot FROM vault_snapshot WHERE kind = 'live'").get().snapshot);
    assert.equal(retained.settings.displayLocale, 'ar');
  } finally { readback.close(); }
  console.log('PASS missing optional Arabic pack falls back to English LTR without losing the saved preference or other language layers.');
} finally {
  if (browser) await browser.app.close();
  await fixture.close();
  await removeDisposable(profile);
}
