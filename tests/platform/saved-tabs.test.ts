import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankTab, loadArrangement, maxClosed, maxTabs, rememberClosed } from '../../src/main/platform/workspaces';

function restore(value: unknown) {
  return loadArrangement({ get: () => value } as unknown as Parameters<typeof loadArrangement>[0], 'personal');
}

test('closing the same ID twice keeps the latest object and preserves other tabs at the same URL', () => {
  const first = { ...blankTab(), url: 'https://example.org/' };
  const other = { ...first, id: blankTab().id };
  const last = { ...first, zoom: 125 };
  const history = [other, first, ...Array.from({ length: maxClosed - 2 }, blankTab)];
  const recent = rememberClosed(history, last);
  assert.equal(recent.length, maxClosed);
  assert.equal(recent[0], last);
  assert.equal(recent[1], other);
  assert.equal(recent.at(-1), history.at(-1));
  assert.equal(new Set(recent.map(tab => tab.id)).size, maxClosed);
  assert.equal(rememberClosed(recent, blankTab()).length, maxClosed);
});

test('startup keeps all 20 closed tabs with a repeated first entry and repairs IDs once', () => {
  const first = { ...blankTab(), url: 'https://example.org/', group: 'Work', muted: true };
  const recent = [first, { ...first }, ...Array.from({ length: maxClosed - 2 }, blankTab)];
  const tabs = [blankTab(), blankTab()];
  const saved = restore({ tabs, recent, activeId: tabs[1].id, vertical: true });
  assert.equal(saved.recent.length, maxClosed);
  assert.equal(saved.recent[0].id, first.id);
  assert.deepEqual({ ...saved.recent[1], id: first.id }, saved.recent[0]);
  assert.equal(new Set(saved.recent.map(t => t.id)).size, maxClosed);
  assert.equal(saved.activeId, tabs[1].id);
  assert.equal(saved.vertical, true);
  assert.deepEqual(restore(saved), saved);
});

test('open tabs take priority over closed IDs and invalid entries never become navigable', () => {
  const a = blankTab(), b = blankTab();
  const bad = [null, false, [], {}, { ...a, url: 'javascript:void(0)' }, { ...a, url: 'file:///tmp' },
    { ...a, zoom: 300 }, { ...a, group: '  ' }, { ...a, title: 'x'.repeat(221) }, { ...a, pinned: 1 }];
  const saved = restore({ tabs: [...bad, a, a], recent: [a, ...bad, b], activeId: a.id });
  assert.equal(saved.tabs[0].id, a.id);
  assert.equal(saved.activeId, a.id);
  assert.equal(saved.tabs.length, 2);
  assert.equal(saved.recent.length, 2);
  assert.equal(new Set([...saved.tabs, ...saved.recent].map(t => t.id)).size, 4);
  assert.equal(restore({ tabs: [], recent: [b], activeId: b.id }).activeId, undefined);
});

test('invalid lists are isolated, limits enforced and database errors still surface', () => {
  const tabs = Array.from({ length: maxTabs + 1 }, blankTab);
  assert.equal(restore({ tabs, recent: null }).tabs.length, maxTabs);
  assert.equal(restore({ tabs: false, recent: tabs, vertical: 'bad' }).recent.length, maxClosed);
  assert.deepEqual(restore(null), restore(undefined));
  const broken = (error: Error) => loadArrangement({ get() { throw error; } } as unknown as
    Parameters<typeof loadArrangement>[0], 'personal');
  assert.deepEqual(broken(new SyntaxError()), restore(undefined));
  assert.throws(() => broken(new Error('database locked')), /database locked/);
});
