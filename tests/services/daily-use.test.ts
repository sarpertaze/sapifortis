import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BrowserDataStore } from '../../src/main/services/data-store';
import { sessionNavigationUrl } from '../../src/main/platform/policy';
import { addressSuggestions } from '../../src/main/services/address-suggestions';
import { searchText } from '../../src/renderer/logic';

test('query variants remain separate for this session only, with scoped removal and sanitized backups', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sapifortis-query-'));
  let data = new BrowserDataStore(root);
  try {
    const base = 'https://travel.test/pick';
    for (const n of [1, 2]) data.recordVisit({ profileId: 'a', privateMode: false,
      url: base + '?product=' + n + '&token=omit#end', visitedAt: n, title: 'Trip ' + n });
    assert.deepEqual(data.history('a').map(item => item.url), [base + '?product=2#end', base + '?product=1#end']);
    assert.deepEqual(data.export('a').data.history.map(item => item.url), [base]);
    const current = data.history('a')[0]!;
    assert.equal(data.removeHistory('b', [current]), 0);
    assert.equal(data.removeHistory('a', [current]), 1);
    assert.equal(data.history('a')[0]?.url, base + '?product=1#end');
    data.close();
    data = new BrowserDataStore(root);
    assert.deepEqual(data.history('a').map(item => item.url), [base]);
    assert.equal(data.history('a')[0]?.title, 'Trip 1');
    assert.equal(sessionNavigationUrl('https://travel.test/auth?q=omit#end'), 'https://travel.test/auth');
    assert.equal(sessionNavigationUrl('https://travel.test/path?session=omit#access_token=omit'), 'https://travel.test/path');
  } finally {
    data.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('manual bookmarks retain safe anchors and can be moved without duplication', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sapifortis-bookmark-'));
  const data = new BrowserDataStore(root);
  try {
    const item = { url: 'https://travel.test/pick?day=2&code=omit#end', title: 'İstanbul Arşivi' };
    const first = data.addBookmark('a', item);
    assert.equal(data.addBookmark('a', item).id, first.id);
    assert.equal(data.moveBookmark('a', first.id, 'Summer'), true);
    assert.equal(data.findBookmark('a', item.url)?.folder, 'Summer');
    assert.throws(() => data.moveBookmark('b', first.id, 'Summer'));
    const alt = data.addBookmark('a', { ...item, folder: 'Other' });
    assert.throws(() => data.moveBookmark('a', alt.id, 'Summer'));
    assert.equal(data.addBookmark('a', { ...item, folder: 'Summer' }).id, first.id);
    assert.equal(data.bookmarks('a').length, 2);
    assert.equal(searchText(item.title, 'tr'), searchText('ISTANBUL arsivi', 'tr'));
    assert.equal(addressSuggestions([], [first], 'istanbul arsivi', 'tr')[0]?.url, 'https://travel.test/pick?day=2#end');
  } finally {
    data.close();
    rmSync(root, { recursive: true, force: true });
  }
});
