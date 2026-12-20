// Run the built app with the pinned Electron binary, a disposable profile and no visible windows.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { app, dialog, webContents } = require('electron');

if (process.argv[2] === 'deliver') {
  // Send a real Windows single-instance notification to the first disposable process.
  app.setPath('userData', process.argv[3]);
  app.exit(app.requestSingleInstanceLock() ? 1 : 0);
} else {
  app.setAppPath(resolve(__dirname, '../..'));
  process.argv.push('--temporary-profile', '--hidden-test-window');
  require('../../dist/main.cjs');
  void check().then(() => app.quit(), error => { console.error(error); app.exit(1); });
}

async function until(check) {
  for (let i = 0; i < 240; i++) {
    const result = await check();
    if (result) return result;
    await wait(50);
  }
  throw Error('Timed out: ' + check.toString());
}

async function check() {
  await app.whenReady();
  const root = app.getPath('userData');
  const shell = await until(() => webContents.getAllWebContents().find(w =>
    w.getURL() === 'sapifortis://app/index.html' && !w.isLoadingMainFrame()));
  const state = () => shell.executeJavaScript('window.sapifortis.invoke("browser.state")');
  const before = await state();
  assert.equal(before.windowVisible, false);
  const first = join(root, 'Atlas seçim #1.htm');
  const next = join(root, 'Atlas 2.html');
  await writeFile(first, '<title>Selected</title>');
  await writeFile(next, '<title>Delivered</title>');
  let calls = 0;
  dialog.showOpenDialog = async (_, options) => {
    calls++;
    assert.deepEqual(options.filters[0].extensions, ['html', 'htm']);
    return { canceled: calls > 1, filePaths: calls === 1 ? [first] : [] };
  };
  const open = contents => contents.sendInputEvent({ type:'keyDown', keyCode:'O', modifiers:['control'] });
  open(shell);
  await until(async () => (await state()).url === pathToFileURL(first).href);
  const selected = await until(() => webContents.getAllWebContents().find(w => w.getTitle() === 'Selected'));
  assert.equal(selected.session.isPersistent(), false);
  open(selected);
  await until(() => calls === 2);
  assert.equal((await state()).tabs.length, before.tabs.length + 1);
  const child = spawn(process.execPath, [__filename, 'deliver', root, next], { stdio:'inherit', windowsHide:true });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
  await until(async () => (await state()).url === pathToFileURL(next).href);
  const delivered = await until(() => webContents.getAllWebContents().find(w => w.getTitle() === 'Delivered'));
  assert.notEqual(delivered.session, selected.session);
  assert.equal((await state()).tabs.length, before.tabs.length + 2);
  assert.equal((await state()).windowVisible, false);
  console.log('PASS Ctrl+O and cancel (stubbed chooser), real second instance, distinct in-memory sessions');
}
