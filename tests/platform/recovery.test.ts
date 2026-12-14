import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionRecovery } from '../../src/main/platform/recovery';
import { blankTab } from '../../src/main/platform/workspaces';

function fixture() {
  const data = new Map<string, unknown>();
  const db = {
    get: (key: string) => structuredClone(data.get(key)),
    set: (key: string, value: unknown) => { data.set(key, structuredClone(value)); },
  };
  const first = { ...blankTab(), url: 'https://example.test/one?id=hidden#section', title: 'do-not-store' };
  const second = { ...blankTab(), url: 'https://example.test/two', pinned: true, muted: true, zoom: 125 };
  const owner = { windowId: 1, profileId: 'default', workspaceId: 'personal', activeId: second.id,
    privateMode: false, recoveryEnabled: true, tabs: [first, second] };
  return { data, db, owner, store: new SessionRecovery(db) };
}

test('recovery never serializes private data, titles, query strings or credential-bearing links', () => {
  const { data, owner, store } = fixture();
  store.checkpoint({ ...owner, privateMode: true });
  store.record({ ...owner, recoveryEnabled: false }, 'window');
  assert.equal(data.size, 0);
  const restricted = [
    'file:///local.txt', 'https://guest:example@site.test/', 'https://site.test/sign-in',
    'https://site.test/%72eset/abc', 'https://site.test/callback?code=abc',
    'https://site.test/redirect#access_token=abc', 'https://site.test/api?session=abc',
  ].map(url => ({ ...blankTab(), url }));
  const origin = { ...owner, tabs: [
    ...owner.tabs, ...restricted, { ...blankTab(), isolated: 'temporary', url: 'https://isolated.test/' },
    { ...blankTab(), extensionId: 'extension', url: 'https://extension.test/' },
  ] };
  store.checkpoint(origin);
  store.record(origin, 'saved', 'Araştırma');
  const [entry] = store.list(owner.profileId);
  assert.deepEqual(entry.tabs.map(item => item.url), ['https://example.test/one', 'https://example.test/two']);
  assert.doesNotMatch(JSON.stringify([...data.values()]), /hidden|section|do-not-store|site\.test|isolated|extension/u);
  assert.throws(() => store.select('another-profile', entry.id, [0]));
  for (const selection of [[], [1, 1], ['0'], [-1], [0, 2]]) {
    assert.throws(() => store.select(owner.profileId, entry.id, selection));
  }
  const result = store.select(owner.profileId, entry.id, [1]);
  assert.equal(result.tabs.length, 1);
  assert.equal(result.tabs[0].pinned, true);
  assert.equal(result.tabs[0].muted, true);
  assert.equal(result.tabs[0].zoom, 125);
  assert.notEqual(result.tabs[0].id, owner.tabs[1].id);
});

test('only unclosed windows are offered as interrupted sessions, scoped to their own profile', () => {
  const { owner, store, db } = fixture();
  const secondary = { ...owner, windowId: 2 };
  store.checkpoint(owner);
  store.checkpoint(secondary);
  store.record(secondary, 'window');
  const restart = new SessionRecovery(db);
  assert.equal(restart.pending('other'), false);
  assert.equal(restart.interrupted('default', 'personal'), true);
  assert.deepEqual(restart.list('default').map(item => item.kind), ['interrupted', 'window']);
  restart.record(owner, 'session');
  const clean = new SessionRecovery(db);
  assert.equal(clean.interrupted('default', 'personal'), false);
  const previous = clean.list('default').find(item => item.kind === 'interrupted')!;
  assert.ok(previous);
  clean.update('default', previous.id, 'dismiss');
  assert.equal(clean.pending('default'), false);
  clean.update('default', previous.id, 'remove');
  assert.throws(() => clean.select('default', previous.id, [0]));
});

test('automatic recovery rolls over without silently evicting named sessions', () => {
  const { owner, store } = fixture();
  for (let i = 0; i < 16; i++) store.record(owner, 'saved', 'Session ' + i);
  assert.throws(() => store.record(owner, 'saved', 'Overflow'), /older saved session/u);
  for (let i = 0; i < 25; i++) store.record(owner, 'workspace');
  assert.equal(store.list('default').filter(row => row.kind === 'workspace').length, 16);
  assert.equal(store.list('default').filter(row => row.kind === 'saved').length, 16);
});
