import assert from 'node:assert/strict';
import { active, chromeUrl, disposableDirectory, fixtureServer, invoke, launchBrowser, removeDisposable, state, until } from './browser-fixture.mjs';

const profile = await disposableDirectory();
const fixture = await fixtureServer({
  '/mute': { title: 'Mute fixture', language: 'en', text: 'A local fixture for tab audio controls.' },
  '/second-tab': { title: 'Second fixture', language: 'en', text: 'A separate tab in the same workspace.' },
  '/isolated-tab': { title: 'Isolated fixture', language: 'en', text: 'A tab in a separate workspace profile.' },
  '/private-tab': { title: 'Private fixture', language: 'en', text: 'A tab in the private window.' },
});
let browser;

try {
  browser = await launchBrowser(profile);
  const { app, shell } = browser;
  async function perform(action, target = shell) {
    const result = await invoke(target, action);
    assert.equal(result.ok, true, result.message || action.type);
  }

  const pageUrl = pathname => fixture.origin + pathname;
  const loadedTab = (pathname, target = shell) => until(async () => {
    const tab = active(await state(target));
    return tab?.url === pageUrl(pathname) && !tab.loading && !tab.error && tab;
  }, `loaded ${pathname}`);
  const nativeAudio = pathname => app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find(item => item.getURL() === url);
    return contents && { id: contents.id, muted: contents.isAudioMuted(), captured: contents.isBeingCaptured() };
  }, pageUrl(pathname));

  const workspace = (await state(shell)).workspaceId;
  await perform({ type: 'navigate', input: pageUrl('/mute') });
  const tab = await loadedTab('/mute');
  assert.equal(tab.audioMuted, false);
  assert.equal((await nativeAudio('/mute')).muted, false);
  const tabButton = shell.getByRole('button', { name: /^Mute fixture/ }).and(shell.locator('.tab-select'));

  await tabButton.focus();
  await tabButton.press('Shift+F10');
  const menu = shell.getByRole('menu', { name: 'Tab actions' });
  await menu.getByRole('menuitem', { name: 'Pin tab', exact: true }).press('ArrowDown');
  const mute = menu.getByRole('menuitem', { name: 'Mute tab', exact: true });
  assert.equal(await mute.evaluate(element => element === document.activeElement), true);
  await shell.keyboard.press('Enter');
  await menu.waitFor({ state: 'hidden' });
  await until(async () => (await state(shell)).tabs.find(item => item.id === tab.id)?.audioMuted, 'muted tab state');
  await shell.getByRole('button', { name: 'Mute fixture · Tab muted', exact: true }).waitFor();
  const original = await nativeAudio('/mute');
  assert.equal(original.muted, true);

  assert.equal((await invoke(shell, { type: 'tabs:mute', id: tab.id })).ok, false);
  assert.equal((await invoke(shell, { type: 'tabs:mute', id: tab.id, muted: 'false' })).ok, false);
  assert.equal((await invoke(shell, { type: 'tabs:mute', id: tab.id, muted: false, extra: true })).ok, false);
  assert.equal((await nativeAudio('/mute')).muted, true);

  const requestsBefore = fixture.requests.filter(item => item.url === '/mute').length;
  await perform({ type: 'reload' });
  await until(() => fixture.requests.filter(item => item.url === '/mute').length > requestsBefore, 'native reload request');
  assert.equal((await loadedTab('/mute')).audioMuted, true);
  assert.equal((await nativeAudio('/mute')).muted, true);

  await perform({ type: 'tabs:new', url: pageUrl('/second-tab') });
  assert.equal((await loadedTab('/second-tab')).audioMuted, false);
  assert.equal((await nativeAudio('/second-tab')).muted, false);
  await until(async () => {
    const background = (await state(shell)).tabs.find(item => item.id === tab.id);
    return background?.lifecycle === 'hidden' && background.protections.every(reason => reason === 'unknown');
  }, 'muted background tab eligible for manual discard');
  const captured = (await nativeAudio('/mute')).captured;
  if (captured) {
    // The desktop test harness can report this text-only fixture as captured.
    assert.equal((await invoke(shell, { type: 'tabs:discard', id: tab.id })).ok, false);
    await app.evaluate(({ webContents }, id) => {
      const contents = webContents.fromId(id);
      contents.isBeingCaptured = () => false;
    }, original.id);
  }
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
  await perform({ type: 'tabs:discard', id: tab.id });
  await until(async () => (await state(shell)).tabs.find(item => item.id === tab.id)?.discarded, 'discarded muted tab');
  await until(async () => !(await nativeAudio('/mute')), 'original web contents destroyed');
  await perform({ type: 'tabs:select', id: tab.id });
  assert.equal((await loadedTab('/mute')).audioMuted, true);
  const remounted = await nativeAudio('/mute');
  assert.notEqual(remounted.id, original.id);
  assert.equal(remounted.muted, true);

  await perform({ type: 'home' });
  await until(async () => !(await nativeAudio('/mute')), 'Home discarded the remounted web contents');
  assert.equal(active(await state(shell)).audioMuted, true);
  await perform({ type: 'navigate', input: pageUrl('/mute') });
  assert.equal((await loadedTab('/mute')).audioMuted, true);
  assert.notEqual((await nativeAudio('/mute')).id, remounted.id);
  assert.equal((await nativeAudio('/mute')).muted, true);

  await perform({ type: 'workspace:create', name: 'Mute fixture isolated', isolated: true });
  await perform({ type: 'navigate', input: pageUrl('/isolated-tab') });
  assert.equal((await loadedTab('/isolated-tab')).audioMuted, false);
  assert.equal((await invoke(shell, { type: 'tabs:mute', id: tab.id, muted: false })).ok, false);
  assert.equal((await nativeAudio('/isolated-tab')).muted, false);
  assert.equal((await nativeAudio('/mute')).muted, true);
  await perform({ type: 'workspace:select', id: workspace });
  assert.equal((await loadedTab('/mute')).audioMuted, true);

  await perform({ type: 'window:private' });
  const privateShell = await until(async () => {
    for (const page of app.context().pages()) {
      if (page !== shell && page.url() === chromeUrl && (await state(page).catch(() => null))?.private) return page;
    }
    return null;
  }, 'private shell');
  await perform({ type: 'navigate', input: pageUrl('/private-tab') }, privateShell);
  const privateTab = await loadedTab('/private-tab', privateShell);
  assert.equal(privateTab.audioMuted, false);
  assert.equal((await invoke(privateShell, { type: 'tabs:mute', id: tab.id, muted: false })).ok, false);
  await perform({ type: 'tabs:mute', id: privateTab.id, muted: true }, privateShell);
  assert.equal((await nativeAudio('/private-tab')).muted, true);
  assert.equal((await nativeAudio('/mute')).muted, true);
  await perform({ type: 'tabs:mute', id: privateTab.id, muted: false }, privateShell);
  assert.equal((await nativeAudio('/private-tab')).muted, false);
  await app.evaluate(async ({ BaseWindow }) => {
    for (const window of BaseWindow.getAllWindows()) {
      const shell = window.contentView.children[0]?.webContents;
      if (shell && await shell.executeJavaScript('window.sapifortis.getState().then(state => state.private)')) window.close();
    }
  });

  await tabButton.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Unmute tab', exact: true }).click();
  await until(async () => !(await state(shell)).tabs.find(item => item.id === tab.id)?.audioMuted, 'unmuted tab state');
  assert.equal((await nativeAudio('/mute')).muted, false);
  assert.equal((await nativeAudio('/second-tab')).muted, false);
  for (const [locale, menuName, muteName] of [
    ['tr', 'Sekme işlemleri', 'Sekmenin sesini kapat'],
    ['sv', 'Flikåtgärder', 'Tysta flik'],
  ]) {
    await perform({ type: 'language:select', locale });
    await until(async () => (await state(shell)).languages?.displayLocale === locale, `display language ${locale}`);
    await tabButton.press('Shift+F10');
    await shell.getByRole('menu', { name: menuName }).getByRole('menuitem', { name: muteName, exact: true }).waitFor();
    await shell.keyboard.press('Escape');
    await shell.getByRole('menu', { name: menuName }).waitFor({ state: 'hidden' });
  }
  console.log('Tab audio checks passed: keyboard menu, pointer menu, English/Turkish/Swedish labels, strict IPC, reload, discard and Home remount, isolated workspace and private window.');
  if (captured) console.log('Manual discard first verified the capture guard, then cleared the capture flag only on the disposable fixture.');
} finally {
  if (browser) await browser.app.close();
  await fixture.close();
  await removeDisposable(profile);
}
