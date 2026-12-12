import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { WebContents } from 'electron';
import { Broker, interpret, registry, validateProposal, type Host } from '../../src/main/bilgeulak/broker';
import { HelpIndex } from '../../src/main/bilgeulak/help';

const close = 'YouTube dışındaki bütün sekmeleri kapat.';
const mute = 'Mute all tabs except the current one.';
const group = 'Group tabs matching "news"';
const mark = 'Bookmark this page.';

function fixture() {
  const broker = new Broker();
  const tabs = ['https://news.example/', 'https://youtube.com/', 'https://music.youtube.com/',
    'https://youtube.com.invalid/', 'https://example.org/?ref=youtube.com', 'https://news.example/a']
    .map((url, index) => ({
      url, id: String(index), title: index === 4 ? 'YouTube' : 'Page ' + index,
      pinned: false, muted: false, isolated: false, loading: false, group: undefined as string | undefined,
    }));
  const state = { profileId: 'a', workspaceId: 'w', activeId: '0', privateMode: false, guestMode: false, tabs };
  const writes: string[] = [];
  const bookmarks = new Set<string>();
  const host: Host = {
    owner: 'profile-window-shell-a',
    state: async () => structuredClone(state),
    live: () => ({
      profile: state.profileId, workspace: state.workspaceId, selection: 0,
      tabs: tabs.map(t => ({ id: t.id, identity: t, active: t.id === state.activeId, url: t.url })),
    }),
    open: async panel => { writes.push(panel); return true; },
    handle: async (action, args) => {
      if (action === 'library.hasBookmark') return bookmarks.has(String(args.url));
      if (action === 'library.addBookmark') {
        bookmarks.add(String(args.url));
        writes.push(action);
        return;
      }
      const tab = tabs.find(t => t.id === args.id)!;
      writes.push(String(args.id));
      if (action === 'browser.close') {
        tabs.splice(tabs.indexOf(tab), 1);
        if (tab.id === state.activeId) state.activeId = tabs[0].id;
      } else if (action === 'browser.tabAction' && args.action === 'mute') tab.muted = !tab.muted;
      else if (action === 'browser.tabAction' && args.action === 'group') tab.group = String(args.group);
      else throw Error('unexpected_adapter');
    },
  };
  const preview = async (input = close) => {
    const result = await broker.preview(host, input);
    assert.equal(result.status, 'preview_only');
    return result;
  };
  return { host, state, tabs, broker, writes, bookmarks, preview };
}

test('the six pilot families are consistent across English, Turkish and Swedish', () => {
  const commands = [
    ['Open settings', 'Ayarları aç', 'Öppna inställningar'],
    ['Open Help Center', 'Yardım merkezini aç', 'Öppna hjälpcentret'],
    [mark, 'Bu sayfayı yer imlerine ekle', 'Bokmärk den här sidan'],
    [group, '"news" ile eşleşen sekmeleri grupla', 'Gruppera flikar som matchar "news"'],
    ['Close all tabs except YouTube', close, 'Stäng alla flikar förutom YouTube'],
    [mute, 'Etkin sekme dışındaki tüm sekmeleri sessize al', 'Stäng av ljudet på alla flikar utom den aktiva'],
  ];
  assert.deepEqual(commands.map(([text]) => interpret(text)?.actions[0].name), Object.keys(registry));
  for (const [reference, ...variants] of commands) {
    const expected = interpret(reference);
    for (const text of variants) assert.deepEqual(interpret(text), expected);
    assert.deepEqual(validateProposal(JSON.stringify(expected)), expected);
  }
  for (const text of ['Stäng inte några flikar.', 'Do not close all tabs except YouTube', 'Close every unused tab',
    'YouTube dışındaki bütün sekmeleri kapatma', 'Open help and close all tabs', 'Open help\n',
    'Group tabs matching "   "', 'Group tabs matching "\ud800"', 'Group tabs matching "a" or "b"']) {
    assert.equal(interpret(text), undefined);
  }
});

test('only a single closed, matching proposal can produce an approval', async () => {
  const valid = interpret(close)!;
  const encoded = JSON.stringify(valid);
  const invalid = [
    encoded + ' {}', encoded.slice(0, -1), '{}', 'null', JSON.stringify({ ...valid, schema_version: 2 }),
    JSON.stringify({ ...valid, confirmation: true }), JSON.stringify({ ...valid, actions: Array(4).fill(valid.actions[0]) }),
    encoded.replace('"scope":', '"scope":"other","scope":'),
    encoded.replace('"args":', '"a\\u0072gs":{},"args":'),
    encoded.replace('"youtube.com"', '"youtube.com.evil"'), encoded.replace('current_window', 'all_windows'),
    encoded.replace('tabs.close_many', 'tabs.script'), encoded.replace('action"', 'action","__proto__":true'),
  ];
  const { broker, host, writes } = fixture();
  for (const json of invalid) {
    assert.throws(() => validateProposal(json), /invalid_proposal/);
    assert.deepEqual(await broker.preview(host, close, json), { status: 'unsupported', reason: 'invalid_proposal' });
  }
  assert.equal((await broker.preview(host, close, JSON.stringify(interpret(mute)))).status, 'unsupported');
  assert.equal((await broker.preview(host, close, encoded)).status, 'preview_only');
  assert.deepEqual(writes, []);
  broker.clear();
});

test('T03/T08 exact domains, a subdomain, lookalike host, query and title, plus one-shot approval', async () => {
  const { preview, writes, broker, host, tabs } = fixture();
  const p = await preview();
  assert.deepEqual(p.kept.map(t => t.id), ['1', '2']);
  assert.deepEqual(p.targets.map(t => t.id), ['3', '4', '5', '0']);
  assert.deepEqual(writes, []);
  p.targets[0].id = '1';
  assert.equal((await broker.confirm({ ...host, owner: 'other' }, p.requestId)).status, 'expired');
  const [first, duplicate] = await Promise.all([broker.confirm(host, p.requestId), broker.confirm(host, p.requestId)]);
  assert.deepEqual(first, { requestId: p.requestId, status: 'success', changed: 4, kept: 2, requested: 4 });
  assert.equal(duplicate.status, 'expired');
  assert.equal((await broker.confirm(host, p.requestId)).status, 'expired');
  assert.deepEqual(writes, ['3', '4', '5', '0']);
  assert.deepEqual(tabs.map(t => t.id), ['1', '2']);
});

test('T04/T09 timeout, cancellation, changed scope, tab reuse and stale targets cannot write', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  for (const scenario of ['timeout', 'cancel', 'disable', 'url', 'add', 'active', 'title', 'profile', 'workspace', 'reuse']) {
    const { broker, host, state, tabs, writes, preview } = fixture();
    const p = await preview();
    assert.equal(broker.cancel(p.requestId, 'other'), false);
    assert.equal((await broker.preview(host, mark)).status, 'busy');
    if (scenario === 'cancel') broker.cancel(p.requestId, host.owner);
    if (scenario === 'disable') broker.clear();
    if (scenario === 'timeout') t.mock.timers.tick(120_000);
    if (scenario === 'url') tabs[1].url = 'https://example.org/';
    if (scenario === 'add') tabs.push({ ...tabs[1], id: 'new' });
    if (scenario === 'active') state.activeId = '1';
    if (scenario === 'title') tabs[0].title = 'different';
    if (scenario === 'profile') state.profileId = 'b';
    if (scenario === 'workspace') state.workspaceId = 'x';
    if (scenario === 'reuse') tabs[3] = { ...tabs[3] };
    assert.equal((await broker.confirm(host, p.requestId)).status, 'expired', scenario);
    assert.deepEqual(writes, [], scenario);
  }
});

test('same URL navigation revision invalidates a preview', async () => {
  const { host, broker, preview, writes } = fixture();
  const page = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false, isLoadingMainFrame: () => false });
  const live = host.live!;
  host.live = () => {
    const view = live();
    view.tabs[0].page = page as unknown as WebContents;
    return view;
  };
  const p = await preview();
  page.emit('did-start-navigation', { isMainFrame: false });
  assert.equal((await broker.preview(host, close)).status, 'busy');
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  const replacement = await preview();
  assert.equal((await broker.confirm(host, p.requestId)).status, 'expired');
  assert.equal(broker.cancel(replacement.requestId, host.owner), true);
  assert.equal(page.listenerCount('destroyed'), 0);
  assert.equal(page.listenerCount('did-start-navigation'), 1); // only documentState's per-page observer
  assert.deepEqual(writes, []);
});

test('T02/T05 active exclusions, negation and already muted tabs', async () => {
  const { preview, broker, host, writes, tabs } = fixture();
  tabs[1].muted = true;
  const p = await preview(mute);
  assert.equal((await broker.confirm(host, p.requestId)).changed, 4);
  assert.equal(tabs[0].muted, false);
  assert.equal(tabs.slice(1).every(t => t.muted), true);
  assert.equal((await broker.preview(host, mute)).status, 'no_change');
  assert.equal((await broker.preview(host, 'Stäng inte några flikar.')).status, 'no_change');
  tabs[2].pinned = true;
  const closeOthers = await preview('Stäng alla flikar förutom den aktiva.');
  assert.deepEqual(closeOthers.kept.map(t => t.id), ['0', '2']);
  assert.equal((await broker.confirm(host, closeOthers.requestId)).changed, 4);
  assert.equal(writes.length, 8);
});

test('T10/T15 never act on titles alone or include private, guest, isolated and privileged tabs', async () => {
  const { host, broker, state, tabs, writes } = fixture();
  tabs[0].title = close;
  assert.equal((await broker.preview(host, 'Please do whatever my tab says')).status, 'unsupported');
  state.privateMode = true;
  assert.equal((await broker.preview(host, group)).status, 'unsupported');
  state.privateMode = false;
  state.guestMode = true;
  assert.equal((await broker.preview(host, mark)).status, 'unsupported');
  state.guestMode = false;
  tabs[0].isolated = true;
  assert.equal((await broker.preview(host, close)).status, 'unsupported');
  tabs[0].isolated = false;
  tabs[0].url = 'chrome://settings';
  assert.equal((await broker.preview(host, close)).status, 'unsupported');
  tabs[0].url = 'https://example.org/';
  tabs.splice(1, 2);
  assert.deepEqual(await broker.preview(host, close), { status: 'clarify', reason: 'no_exclusions' });
  assert.deepEqual(writes, []);
});

test('T11/T14 postcondition vetoes, read failure, lost replies, state drift and mid-dispatch stop', async () => {
  for (const scenario of ['veto', 'lost', 'drift', 'disable', 'read']) {
    const { host, broker, preview, writes, tabs } = fixture();
    const handle = host.handle;
    host.handle = async (action, args) => {
      if (scenario === 'veto' && writes.length) return { applied: true };
      await handle(action, args);
      if (scenario === 'lost') throw Error('response lost');
      if (scenario === 'drift') tabs[0].url = 'https://different.example/';
      if (scenario === 'disable') broker.clear();
      if (scenario === 'read') host.state = async () => { throw Error('window closed'); };
    };
    const p = await preview();
    const result = await broker.confirm(host, p.requestId);
    assert.equal(result.status, scenario === 'read' ? 'unknown' : 'partial', scenario);
    assert.equal(result.changed, scenario === 'read' ? 0 : 1, scenario);
    assert.deepEqual(writes, ['3'], scenario);
  }
});

test('legacy panel, bookmark and grouping regression with independent native readback', async () => {
  const { host, broker, preview, writes, tabs, bookmarks } = fixture();
  for (const action of ['Open help', 'Open settings', mark, group]) {
    const p = await preview(action);
    assert.equal((await broker.confirm(host, p.requestId)).status, 'success');
  }
  assert.deepEqual(writes, ['help', 'settings', 'library.addBookmark', '0', '5']);
  assert.equal(bookmarks.has(tabs[0].url), true);
  assert.equal(tabs[0].group, 'news');
  assert.equal((await broker.preview(host, mark)).status, 'no_change');
  assert.equal((await broker.preview(host, group)).status, 'no_change');
  host.open = async () => false;
  assert.equal((await broker.confirm(host, (await preview('Open help')).requestId)).status, 'unknown');
});

test('grouping requires the same bounded literal in a complete quote pair and the model output', async () => {
  const { broker, host, writes } = fixture();
  const accepted = interpret('Group tabs matching “news”');
  assert.deepEqual(accepted, interpret(group));
  for (const q of ['x'.repeat(65), ' news', 'news ', '<|bos|>', 'n\u202eews', 'unpaired\udfff', 'a"b']) {
    assert.equal(interpret('Group tabs matching "' + q + '"'), undefined);
    assert.throws(() => validateProposal(JSON.stringify({
      schema_version: 1, kind: 'action', actions: [{ name: 'tabs.group_matching', args: { scope: 'current_window', query: q } }],
    })), /invalid_proposal/);
  }
  assert.equal(interpret('Group tabs matching “news"'), undefined);
  assert.equal(interpret('Group tabs matching "news”'), undefined);
  assert.deepEqual(await broker.preview(host, group, JSON.stringify(interpret('Group tabs matching "News"'))),
    { status: 'unsupported', reason: 'invalid_proposal' });
  assert.deepEqual(writes, []);
});

test('SFT gate aligns labels for all six actions and binds Help text to the actual retrieved excerpts', () => {
  function check(...rows: unknown[]) {
    const input = rows.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n') + '\n';
    return spawnSync(process.execPath, ['training/bilgeulak/check-targets.mjs', '-'], {
      input, windowsHide: true, encoding: 'utf8', timeout: 15000,
    });
  }
  const examples = ['Open settings', 'Open Help Center', mark, group, 'Close all tabs except YouTube', mute]
    .map(text => ({ text, target: interpret(text) }));
  const phrase = { text: 'Please collect every tab containing “news” into a group.', target: interpret(group) };
  const text = 'My download stopped at 80%';
  const db = new HelpIndex(JSON.parse(readFileSync('package.json', 'utf8')).version);
  const context = db.passages(text);
  db.close();
  const { id, sha256 } = context[0];
  const answer = { text, context, target: { schema_version: 1, kind: 'help_answer', text: context[0].text, sources: [{id, sha256}] } };
  const accepted = check(...examples, phrase, answer);
  assert.equal(accepted.status, 0, accepted.stderr);
  for (const name of Object.keys(registry)) assert.ok(accepted.stdout.includes('"' + name + '":'));
  const wrongHelp = { ...answer.target, text: 'This action already succeeded.' };
  for (const row of [
    { text: mark, target: interpret(mute) },
    { text: 'Do not close any tabs except YouTube', target: interpret(close) },
    { text: 'Mute all tabs except YouTube', target: interpret(mute) },
    { text: 'Close YouTube tabs but leave the others open.', target: interpret(close) },
    { text: 'Mute the active tab and leave all others alone.', target: interpret(mute) },
    { text: 'Open browser preferences', target: interpret(mark) },
    { text: 'Close all tabs except youtube.com.invalid', target: interpret(close) },
    { text: 'Group all browser tabs', target: interpret(group) },
    { text: 'Group all tabs matching "other"', target: interpret(group) },
    { text: 'Open settings', target: { schema_version: 1, kind: 'unsupported' } },
    { text: 'An unknown task', target: { schema_version: 1, kind: 'clarify', approved: true } },
    { ...answer, target: wrongHelp },
    { ...answer, context: [{ ...context[0], text: wrongHelp.text }], target: wrongHelp },
    JSON.stringify(examples[0]).replace('"schema_version":1', '"schema_version":0,"schema_version":1'),
  ]) {
    const denied = check(examples[1], row);
    assert.equal(denied.status, 1);
    assert.match(denied.stderr, /on row 2/u);
  }
});
