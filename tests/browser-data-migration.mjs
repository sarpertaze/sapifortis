import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { inspectBookmarkSource } from '../src/main/bookmark-file.ts';
import { mergeBookmarkTree, readBookmarkHtml, writeBookmarkHtml } from '../src/main/bookmark-tree.ts';
import { exportHistory, inspectHistorySource, mergeHistory } from '../src/main/history-transfer.ts';
import { loadWindowsResources } from '../src/main/windows-resources.ts';
import { disposableDirectory, removeDisposable } from './browser-fixture.mjs';

const windows = loadWindowsResources(path.resolve('native/sapifortis-core.node'));
const cases = [
  ['chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'chrome://bookmarks/'],
  ['edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'edge://favorites/'],
  ['brave', 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', 'brave://bookmarks/'],
];
const server = createServer((_request, response) => response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  .end('<title>İzmir history fixture</title><h1>Native history migration fixture</h1>'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const pageUrl = 'http://127.0.0.1:' + server.address().port + '/history-fixture';
const link = 'https://example.test/bookmark-fixture?a=1&b=2';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const htmlTimePrecision = (nodes) => nodes.map((node) => node.kind === 'folder'
  ? { ...node, children: htmlTimePrecision(node.children) }
  : { ...node, addedAt: Math.floor(node.addedAt / 1000) * 1000 });
let failures = 0;

try {
  for (const [browser, executablePath, webUi] of cases) {
    const directory = await disposableDirectory();
    let context;
    try {
      context = await chromium.launchPersistentContext(directory, {
        executablePath, headless: true, timeout: 14_000, args: ['--no-first-run', '--disable-background-networking'],
      });
      const version = context.browser().version();
      const page = context.pages()[0];
      await page.goto(pageUrl + '?test=isolated#test', { timeout: 8_000 });
      await page.goto(webUi, { timeout: 8_000 });
      await page.evaluate(async (url) => {
        const tree = await chrome.bookmarks.getTree();
        const outer = await chrome.bookmarks.create({ parentId: tree[0].children[0].id, title: 'İzmir & Åland' });
        const inner = await chrome.bookmarks.create({ parentId: outer.id, title: '資料' });
        await chrome.bookmarks.create({ parentId: inner.id, title: 'İpek', url });
      }, link);
      await context.close();
      context = undefined;
      const profile = path.join(directory, 'Default');
      const bookmarkFile = path.join(profile, 'Bookmarks');
      const historyFile = path.join(profile, 'History');
      const before = await Promise.all([bookmarkFile, historyFile].map(async (file) => sha256(await readFile(file))));
      const bookmarks = await inspectBookmarkSource(browser, profile, windows);
      const history = await inspectHistorySource(browser, profile, windows);
      const merged = mergeBookmarkTree({ bookmarks: [], bookmarkFolders: [] }, 'shared', bookmarks.tree);
      assert.equal(merged.bookmarks.find((row) => row.title === 'İpek')?.url, link);
      assert.ok(merged.bookmarkFolders.some((row) => row.name === '資料' && row.parentId));
      assert.deepEqual(readBookmarkHtml(writeBookmarkHtml(merged, 'shared')).nodes, htmlTimePrecision(bookmarks.tree.nodes));
      assert.ok(history.visits.some((entry) => entry.url === pageUrl && entry.visitedAt > 0));
      const imported = mergeHistory([], 'shared', history.visits);
      assert.equal(mergeHistory(imported.result, 'shared', history.visits).added, 0);
      assert.ok(JSON.parse(exportHistory(imported.result, 'shared')).visits.some((entry) => entry.url === pageUrl));
      const after = await Promise.all([bookmarkFile, historyFile].map(async (file) => sha256(await readFile(file))));
      assert.deepEqual(after, before);
      console.log(JSON.stringify({
        browser, version, executableSha256: sha256(await readFile(executablePath)),
        bookmarkLinks: bookmarks.tree.links, bookmarkFolders: bookmarks.tree.folders, historyVisits: history.visits.length,
        unicodeAndNesting: true, historyUrlRedaction: true, untouchedSourceHashes: before,
        htmlRoundTrip: 'Sapifortis writer and parser',
      }));
    } catch (error) {
      ++failures;
      console.log(JSON.stringify({ browser, error: error.message.split(/\r?\n/u)[0].replaceAll(directory, '<disposable>') }));
    } finally {
      await context?.close().catch(() => undefined);
      await removeDisposable(directory);
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
if (failures) process.exitCode = 1;
