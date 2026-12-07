import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readBookmarkHtml, writeBookmarkHtml } from '../src/main/bookmark-tree.ts';
import { disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';

const require = createRequire(import.meta.url);
const { firefox } = require(process.argv[2] ? path.resolve(process.argv[2]) : 'playwright');
const profile = await disposableDirectory();
const html = path.join(profile, 'bookmarks.html');
const url = 'https://example.test/firefox-interchange';
const outer = 'İzmir & Åland';
const inner = '日本語';
const title = 'Återläsning';

function findImportedBookmark() {
  let db;
  try {
    db = new DatabaseSync(path.join(profile, 'places.sqlite'), { readOnly: true, allowExtension: false });
    return db.prepare(`SELECT bookmark.title AS title, child.title AS inner, parent.title AS outer
      FROM moz_bookmarks AS bookmark
      JOIN moz_places AS place ON place.id = bookmark.fk
      JOIN moz_bookmarks AS child ON child.id = bookmark.parent
      JOIN moz_bookmarks AS parent ON parent.id = child.parent
      WHERE place.url = ? AND bookmark.title = ? AND child.title = ? AND parent.title = ?`)
      .get(url, title, inner, outer);
  } catch (error) {
    if (error.code !== 'ERR_SQLITE_ERROR') throw error;
    return undefined;
  } finally { db?.close(); }
}

let context;
try {
  await writeFile(html, writeBookmarkHtml({
    bookmarkFolders: [
      { id: 'outer', profile: 'shared', parentId: null, name: outer },
      { id: 'inner', profile: 'shared', parentId: 'outer', name: inner },
    ],
    bookmarks: [{ id: 'fixture', profile: 'shared', folder: inner, folderId: 'inner', url, title, addedAt: 1000 }],
  }, 'shared'), { flag: 'wx' });
  context = await firefox.launchPersistentContext(profile, {
    headless: true, timeout: 15_000, viewport: null,
    firefoxUserPrefs: {
      'browser.shell.checkDefaultBrowser': false,
      'browser.places.importBookmarksHTML': true,
      'browser.bookmarks.autoExportHTML': true,
    },
  });
  const version = context.browser()?.version();
  await until(findImportedBookmark, 'Firefox native bookmark tree', 8_000);
  console.log(JSON.stringify({ browser: 'Firefox', version, sapifortisExportReadByBrowser: true }));
  await rename(html, path.join(profile, 'source.html'));
  await context.close();
  context = undefined;
  const tree = readBookmarkHtml(await readFile(html, 'utf8')).nodes;
  const contains = (nodes) => nodes.some((node) => node.kind === 'folder' && (
    node.name === outer && node.children.some((folder) => folder.kind === 'folder' && folder.name === inner &&
      folder.children.some((bookmark) => bookmark.kind === 'link' && bookmark.url === url && bookmark.name === title)) ||
    contains(node.children)
  ));
  assert.ok(contains(tree), 'Sapifortis should read the original hierarchy from Firefox-generated HTML.');
  console.log(JSON.stringify({ browser: 'Firefox', version, mechanism: 'startup import and shutdown export',
    nativeExportReadBySapifortis: true, sapifortisExportReadByBrowser: true }));
} finally {
  await context?.close().catch(() => undefined);
  await removeDisposable(profile);
}
