import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { readBookmarkHtml, writeBookmarkHtml } from '../src/main/bookmark-tree.ts';
import { disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';

const execute = promisify(execFile);
const picker = fileURLToPath(new URL('browser-bookmarks-dialog.ps1', import.meta.url));
const cases = [
  ['chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'chrome://bookmarks/'],
  ['edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'edge://favorites/'],
  ['brave', 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'brave://bookmarks/'],
];
const nativeLink = 'https://example.test/native-export';
const sapifortisLink = 'https://example.test/sapifortis-export';
let failures = 0;
const only = process.argv[2];
if (only && !cases.some(([name]) => name === only)) throw Error('Expected chrome, edge or brave.');

for (const [browser, executablePath, webUi] of cases.filter(([name]) => !only || only === name)) {
  const root = await disposableDirectory();
  const files = await disposableDirectory();
  let context;
  let phase = 'launch';
  try {
    context = await chromium.launchPersistentContext(root, {
      executablePath, headless: false, chromiumSandbox: true, timeout: 15_000,
      args: ['--no-first-run', '--disable-background-networking'],
    });
    const version = context.browser().version();
    const rootCdp = await context.browser().newBrowserCDPSession();
    const processes = await rootCdp.send('SystemInfo.getProcessInfo');
    const pid = processes.processInfo.find((process) => process.type === 'browser').id;
    await rootCdp.detach();
    const page = context.pages()[0];
    await page.goto(webUi);
    await page.bringToFront();
    await page.evaluate(async (link) => {
      const tree = await chrome.bookmarks.getTree();
      const parentId = tree[0].children[0].id;
      const outer = await chrome.bookmarks.create({ parentId, title: 'İzmir & Åland' });
      const inner = await chrome.bookmarks.create({ parentId: outer.id, title: '日本語' });
      await chrome.bookmarks.create({ parentId: inner.id, title: 'İpek', url: link });
    }, nativeLink);

    const choose = (operation, file) => execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      picker, '-BrowserPid', String(pid), '-Operation', operation, '-File', file], { windowsHide: true, timeout: 12_000 });
    phase = 'native HTML export';
    const nativeFile = path.join(files, 'browser-export.html');
    await page.evaluate(() => chrome.bookmarkManagerPrivate.export());
    await choose('save', nativeFile);
    const contents = await until(() => readFile(nativeFile, 'utf8').catch(() => ''),
      'browser-created bookmarks HTML', 8_000);
    const decoded = JSON.stringify(readBookmarkHtml(contents).nodes);
    for (const name of ['İzmir & Åland', '日本語', 'İpek', nativeLink]) assert.ok(decoded.includes(name));

    phase = 'native HTML import';
    const fromSapifortis = path.join(files, 'sapifortis-export.html');
    await writeFile(fromSapifortis, writeBookmarkHtml({
      bookmarkFolders: [
        { id: 'root', profile: 'shared', parentId: null, name: 'Sapifortis Ελληνικά' },
        { id: 'child', profile: 'shared', parentId: 'root', name: '資料' },
      ],
      bookmarks: [{ id: 'fixture', profile: 'shared', folder: '資料', folderId: 'child',
        url: sapifortisLink, title: 'Återläsning', addedAt: 1000 }],
    }, 'shared'), { flag: 'wx' });
    await page.evaluate(() => chrome.bookmarkManagerPrivate.import());
    await choose('open', fromSapifortis);
    await until(async () => page.evaluate((url) => {
      const verify = (folder) => folder.title === 'Sapifortis Ελληνικά' &&
        folder.children?.some((child) => child.title === '資料' &&
          child.children?.some((item) => item.url === url && item.title === 'Återläsning')) ||
        folder.children?.some(verify);
      return chrome.bookmarks.getTree().then((tree) => tree.some(verify));
    }, sapifortisLink), 'receiving browser bookmark hierarchy', 8_000);
    console.log(JSON.stringify({ browser, version, nativeExportReadBySapifortis: true, sapifortisExportReadByBrowser: true }));
  } catch (error) {
    ++failures;
    console.log(JSON.stringify({ browser, phase, error: (error.stderr?.trim() || error.message).replaceAll(root, '<test-profile>')
      .replaceAll(files, '<test-files>').split(/\r?\n/u).slice(0, 5).join(' ').slice(0, 640) }));
  } finally {
    await context?.close().catch(() => undefined);
    await removeDisposable(root);
    await removeDisposable(files);
  }
}
if (failures) process.exitCode = 1;
