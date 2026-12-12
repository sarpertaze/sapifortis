import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { BrowserDataStore } from '../../src/main/services/data-store.js';
import { ExtensionLibrary } from '../../src/main/services/extension-library.js';

const owner = { profileId: 'approved', privateMode: false };

async function withStore(work: (data: BrowserDataStore, extension: ExtensionLibrary) => void) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'sapifortis-extension-library-'));
  const data = new BrowserDataStore(root);
  try {
    work(data, new ExtensionLibrary(data));
  } finally {
    data.close();
    const target = await realpath(root);
    if (dirname(target) === parent && basename(target).startsWith('sapifortis-extension-library-')) {
      await rm(target, { recursive: true, force: true });
    }
  }
}

test('extension history uses only approved-profile data and searches sanitized URLs', () => withStore((data, extension) => {
  const recent = Date.now() - 1000;
  const older = recent - 48 * 60 * 60 * 1000;
  const add = (url: string, title: string, visitedAt: number, profileId = owner.profileId, privateMode = false) =>
    data.recordVisit({ profileId, privateMode, url, title, visitedAt });
  add('https://example.com/dictionary?q=fixture-marker#section', 'Dictionary', recent);
  add('https://example.com/dictionary?q=previous-query', 'Dictionary earlier', recent - 100);
  add('https://example.com/second', 'Dictionary older', recent - 500);
  add('https://example.com/old', 'Archive', older);
  add('https://example.com/unshared', 'Unshared', recent, 'separate');
  add('https://example.com/private', 'Private', recent, owner.profileId, true);
  const search = (options: unknown) => extension.handle(owner, 'history.search', [options]);

  assert.deepEqual(search({ text: 'DICT', maxResults: 1 }).map(({ url, title }) => [url, title]),
    [['https://example.com/dictionary', 'Dictionary']]);
  assert.deepEqual(search({ text: '' }).map(({ url }) => url), ['https://example.com/dictionary', 'https://example.com/second']);
  assert.deepEqual(search({ text: '', startTime: older, endTime: recent - 500 }).map(({ url }) => url), ['https://example.com/old']);
  assert.equal(search({ text: '', startTime: 0, maxResults: 0 }).length, 3);
  assert.equal(search({ text: 'fixture-marker' }).length, 0);
  assert.deepEqual(search({ text: 'Dictionary' }).map(({ id }) => id), search({ text: '' }).map(({ id }) => id));
  assert.throws(() => search({ text: '', startTime: Number.NaN }), /date/u);
  assert.throws(() => search({ text: '', maxResults: -1 }), /search/u);
  assert.throws(() => extension.handle({ ...owner, privateMode: true }, 'history.search', [{ text: '' }]), /regular profile/u);
  assert.throws(() => extension.handle(owner, 'history.deleteAll', []), /Unsupported/u);
  assert.equal(data.history(owner.profileId).length, 4);
}));

test('extension bookmarks expose actual hierarchy and shallow scoped ID lookup without writes', () => withStore((data, extension) => {
  const folder = randomUUID();
  const nested = randomUUID();
  const empty = randomUUID();
  const time = Date.now() - 1000;
  data.importBookmarks(owner.profileId, { bookmarks: [], folders: [
    { id: folder, title: 'Projects', createdAt: time },
    { id: nested, title: 'Research', parent: folder, createdAt: time + 1 },
    { id: empty, title: 'Empty', parent: folder, createdAt: time + 2 },
  ] });
  const bookmark = data.addBookmark(owner.profileId, { title: 'Reference', parent: nested,
    url: 'https://example.com/reference?page=2&access_token=fixture-a&sessionId=fixture-b#top' });
  const foreign = data.addBookmark('separate', { title: 'Separate', url: 'https://example.com/other' });
  const [root] = extension.handle(owner, 'bookmarks.getTree', []);
  assert.equal(root?.id, '0');
  assert.ok(root && 'children' in root);
  assert.deepEqual(root.children?.[0]?.children?.map(({ title, index }) => [title, index]), [['Research', 0], ['Empty', 1]]);
  assert.deepEqual(root.children?.[0]?.children?.[1]?.children, []);
  assert.deepEqual(root.children?.[0]?.children?.[0]?.children?.[0], { id: bookmark.id,
    title: 'Reference', parentId: nested, index: 0, dateAdded: bookmark.createdAt, url: 'https://example.com/reference?page=2', syncing: false });
  const selected = extension.handle(owner, 'bookmarks.get', [[bookmark.id, folder]]);
  assert.deepEqual(selected.map(({ id }) => id), [bookmark.id, folder]);
  assert.equal(Object.hasOwn(selected[1], 'children'), false);
  assert.throws(() => extension.handle(owner, 'bookmarks.get', [foreign.id]), /not found/u);
  assert.throws(() => extension.handle(owner, 'bookmarks.get', [[]]), /Invalid bookmark ID/u);
  assert.throws(() => extension.handle(owner, 'bookmarks.getTree', [{ profileId: 'separate' }]), /Unsupported/u);
  assert.throws(() => extension.handle(owner, 'bookmarks.create', [{ title: 'Disallowed' }]), /Unsupported/u);
  assert.throws(() => extension.handle({ ...owner, privateMode: true }, 'bookmarks.getTree', []), /regular profile/u);
  assert.equal(data.bookmarks(owner.profileId)[0]?.url, bookmark.url);
}));
