import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { active, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const screenshots = 'test-results/home-ai-localized';
await mkdir(screenshots, { recursive: true });
const fixture = await fixtureServer();
const profile = await disposableDirectory();
const url = `${fixture.origin}/article`;
let browser;

try {
  browser = await launchBrowser(profile);
  const { app, shell } = browser;
  const localize = async (language) => {
    const result = await invoke(shell, { type: 'settings', patch: { language } });
    assert.equal(result.ok, true, result.message);
    await shell.waitForFunction((value) => document.documentElement.lang === value, language);
  };
  const shot = (name) => shell.screenshot({ path: path.join(screenshots, name), animations: 'disabled' });

  await localize('tr');
  const home = shell.getByRole('main').filter({ has: shell.getByRole('heading', { name: 'Sapifortis', exact: true }) });
  await home.getByRole('button', { name: 'Web Araması', exact: true }).waitFor();
  await home.getByRole('textbox', { name: 'Web’de arayın veya bir adres girin' }).waitFor();
  await home.getByRole('button', { name: 'Sapifortis AI', exact: true }).click();
  await home.getByText('Yapay zekâ kapalı', { exact: true }).waitFor();
  await shot('turkish-home-ai.png');

  await localize('sv');
  await home.getByText('AI är avstängd', { exact: true }).waitFor();
  await home.getByRole('group', { name: 'Startsideläge' }).getByRole('button', { name: 'Webbsökning', exact: true }).click();
  const search = home.getByRole('textbox', { name: 'Sök på webben eller ange en adress' });
  await shot('swedish-web-search.png');
  await search.fill(url);
  await search.press('Enter');
  await until(async () => {
    const tab = active(await state(shell));
    return tab?.url === url && !tab.loading && !tab.error;
  }, 'local article committed');

  const siteBounds = () => app.evaluate(({ BaseWindow }, target) => {
    const site = BaseWindow.getAllWindows()[0].contentView.children.find((view) => view.webContents?.getURL() === target);
    return site?.getBounds() ?? null;
  }, url);
  const before = await until(async () => {
    const bounds = await siteBounds();
    return bounds?.width > 0 ? bounds : null;
  }, 'article view bounds');
  await shell.getByRole('button', { name: 'Öppna AI-sidofältet', exact: true }).click();
  const sidebar = shell.getByRole('complementary', { name: 'Sapifortis AI' });
  await sidebar.getByText('AI är avstängd', { exact: true }).waitFor();
  const side = await sidebar.boundingBox();
  assert.ok(side && side.width > 0);
  await until(async () => {
    const bounds = await siteBounds();
    return bounds?.width > 0 && bounds.width < before.width && bounds.x + bounds.width <= Math.ceil(side.x);
  }, 'article kept visible beside the sidebar');
  assert.equal(active(await state(shell)).url, url);
  await shot('swedish-ai-sidebar.png');
  await sidebar.getByRole('heading').press('Escape');
  await sidebar.waitFor({ state: 'hidden' });
  await until(async () => (await siteBounds())?.width === before.width, 'article restored to original width');
  console.log('PASS Turkish and Swedish Home controls, local URL navigation, and Swedish AI sidebar alongside a native webpage.');
} finally {
  if (browser) {
    const child = browser.app.process();
    if (child.exitCode === null && child.signalCode === null) {
      await browser.app.evaluate(({ app }) => { setImmediate(() => app.quit()); });
      await until(() => child.exitCode !== null || child.signalCode !== null, 'Electron shutdown');
    }
  }
  await fixture.close();
  await removeDisposable(profile);
}
