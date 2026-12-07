import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Session } from 'electron';
import { MemoryGovernor, PressureHysteresis } from '../src/main/memory-governor';
import { KeepActiveSlots, savedSlotKey } from '../src/main/keep-active';
import { TabInactivity } from '../src/main/tab-inactivity';
import { inspectBookmarkDestination, inspectBookmarkSource, writeBookmarkFile } from '../src/main/bookmark-file';
import { bookmarkLimits, mergeBookmarkTree, readBookmarkHtml, readChromiumBookmarkStore, writeBookmarkHtml } from '../src/main/bookmark-tree';
import { exportHistory, inspectHistorySource, mergeHistory } from '../src/main/history-transfer';
import { mergeLogins, readPasswordCsv } from '../src/main/password-transfer';
import { parseAction } from '../src/main/policy';
import { Vault } from '../src/main/vault';
import { initialData, validateData, validateSettings } from '../src/main/vault-schema';
import { loadWindowsResources } from '../src/main/windows-resources';
import { memoryModeIds, memoryProfiles } from '../src/shared/memory-profiles';
import { defaultSettings } from '../src/shared/contracts';

test('legacy settings load in Default and settings actions cannot switch performance profiles', () => {
  assert.deepEqual(memoryModeIds.map((id) => {
    const profile = memoryProfiles[id];
    return [profile.name, profile.idleMs, profile.hints];
  }), [
    ['Default', 5000, 0],
    ['Ultra Light', 10000, 0],
    ['Light', 15000, 0],
    ['Balanced', 30000, 1],
    ['Heavy', 60000, 2],
    ['Ultra Heavy', 90000, 4],
  ]);
  const { memoryMode: _mode, heavyKeepActive: _heavy, ultraHeavyKeepActive: _ultraHeavy, ...legacy } = defaultSettings;
  assert.equal(defaultSettings.memoryMode, 'epic-light');
  assert.equal(validateSettings(legacy).memoryMode, 'epic-light');
  for (const memoryMode of [...memoryModeIds, 'constructor']) {
    assert.equal(validateSettings({ ...legacy, memoryMode }).memoryMode, 'epic-light');
    assert.equal(parseAction({ type: 'settings', patch: { memoryMode } }), null);
  }
  assert.equal(validateSettings(legacy).heavyKeepActive, 0);
  assert.equal(validateSettings(legacy).ultraHeavyKeepActive, 2);
  for (const capacity of [0, 1, 2, 3, 4, 5]) {
    assert.equal(validateSettings({ ...legacy, ultraHeavyKeepActive: capacity }).ultraHeavyKeepActive, capacity);
    assert.equal(parseAction({ type: 'settings', patch: { ultraHeavyKeepActive: capacity } }), null);
    assert.equal(parseAction({ type: 'settings', patch: { heavyKeepActive: capacity } }), null);
  }
  for (const invalid of [null, '3', -1, 1.5, 6, NaN]) {
    assert.throws(() => validateSettings({ ...legacy, heavyKeepActive: invalid }), /capacity/);
    assert.equal(parseAction({ type: 'settings', patch: { ultraHeavyKeepActive: invalid } }), null);
  }
  const { memoryExemptions: _exemptions, ...oldVault } = initialData();
  assert.deepEqual(validateData(oldVault).memoryExemptions, {});
  assert.throws(() => validateData({ ...oldVault, memoryExemptions: { 'private-test': ['https://a.test'] } }), /Private profiles/);
});

test('inactivity expires continuous eligibility exactly once at the six profile deadlines', () => {
  for (const [index, mode] of memoryModeIds.entries()) {
    let time = 100;
    let expired = 0;
    const inactivity = new TabInactivity(mode, () => time);
    const key = {};
    const observation = { contents: {}, generation: 1 };
    inactivity.observe(key, () => observation, () => ++expired);
    time += [5000, 10000, 15000, 30000, 60000, 90000][index] - 1;
    inactivity.drain();
    assert.equal(expired, 0);
    time++;
    inactivity.drain();
    assert.equal(expired, 1);
    time++;
    inactivity.drain();
    assert.equal(expired, 1);
  }
});

test('inactivity cancels protected work, rechecks identity, recalculates modes and starts fresh after sleep', () => {
  let time = 0;
  const inactivity = new TabInactivity('balanced', () => time);
  const tab = {};
  let contents = {};
  let generation = 1;
  let eligible = true;
  let expired = 0;
  const refresh = () => inactivity.observe(tab, () => eligible ? { contents, generation } : undefined, () => ++expired);
  refresh();
  time = 3000;
  inactivity.setMode('epic-light');
  assert.equal(inactivity.age(tab), 3000);
  eligible = false;
  refresh();
  time = 8000;
  inactivity.drain();
  assert.equal(expired, 0);
  eligible = true;
  refresh();
  time = 13000;
  contents = {};
  ++generation;
  inactivity.drain();
  assert.equal(expired, 0);
  assert.equal(inactivity.age(tab), 0);
  inactivity.setSuspended(true);
  time = 500000;
  inactivity.drain();
  inactivity.setSuspended(false);
  refresh();
  time += 4999;
  inactivity.drain();
  assert.equal(expired, 0);
  time++;
  inactivity.drain();
  assert.equal(expired, 1);
});

test('simultaneous inactivity deadlines drain in bounded batches', () => {
  let time = 0;
  let expired = 0;
  const inactivity = new TabInactivity('epic-light', () => time);
  for (let index = 0; index < 17; index++) {
    const contents = {};
    inactivity.observe(contents, () => ({ contents, generation: 1 }), () => ++expired);
  }
  time = 5000;
  for (const expected of [8, 16, 17]) {
    inactivity.drain();
    assert.equal(expired, expected);
  }
});

test('one application quota parks overflow, replaces only an effective assignment and preserves regular order', () => {
  const normal = savedSlotKey('personal', 'duplicate');
  const sameId = savedSlotKey('work', 'duplicate');
  const confidential = 'private/window/tab';
  const slots = new KeepActiveSlots([]);
  assert.equal(slots.assign(normal, 0), false);
  for (const key of [normal, confidential, sameId, 'live/window/4', 'live/window/5']) {
    assert.equal(slots.assign(key, 5), true);
  }
  assert.equal(slots.assign('live/window/6', 5), false);
  assert.equal(slots.state(sameId, 2), 'parked');
  assert.equal(slots.assign('live/window/6', 2, sameId), false);
  assert.equal(slots.assign(sameId, 2, confidential), true);
  assert.equal(slots.state(sameId, 2), 'effective');
  assert.equal(slots.state(confidential, 5), 'none');
  assert.equal(slots.prioritize(sameId), true);
  assert.deepEqual(slots.saved, [sameId, normal]);
  assert.deepEqual(new KeepActiveSlots(slots.saved).ordered, [sameId, normal]);
  assert.equal(slots.release(sameId), true);
  assert.equal(slots.state(normal, 1), 'effective');
});

test('vault keeps only ordered assignments to existing regular web tabs and legacy records have none', () => {
  const data = initialData();
  const tab = { id: 'one', url: 'https://example.test/', title: '', pinned: false, parentId: null, group: '' };
  data.workspaces[0].tabs = [tab];
  data.keepActiveTabs = ['private/window/tab', 'saved/personal/missing', savedSlotKey(data.workspaces[0].id, tab.id)];
  assert.deepEqual(validateData(data).keepActiveTabs, [savedSlotKey(data.workspaces[0].id, tab.id)]);
  const { keepActiveTabs, ...legacy } = data;
  assert.deepEqual(validateData(legacy).keepActiveTabs, []);
  assert.throws(() => validateData({ ...data, keepActiveTabs: [keepActiveTabs[2], keepActiveTabs[2]] }), /Duplicate/);
});

test('pressure entry, neutral range, recovery and sleep handling use consecutive samples', () => {
  const signal = new PressureHysteresis();
  for (const reading of [2, 2, 2, 2]) assert.equal(signal.sample(reading), false);
  assert.equal(signal.state, 'unknown');
  signal.sample(2);
  assert.equal(signal.state, 'normal');
  for (const reading of [1, 1, 0, 1, 1]) signal.sample(reading);
  assert.equal(signal.state, 'normal');
  signal.sample(1);
  assert.equal(signal.state, 'low');
  for (const reading of [2, 0, 2, 2, 2, 2]) signal.sample(reading);
  assert.equal(signal.state, 'low');
  signal.sample(2);
  assert.equal(signal.state, 'normal');
  signal.sample(-1);
  assert.equal(signal.state, 'unknown');
  signal.reset();
  assert.equal(signal.sample(2), false);
});

test('favicon cache is scoped, pressure-bounded and trimmed on a live mode switch', async () => {
  const image = Buffer.alloc(12_000);
  image.set(Buffer.from('89504e470d0a1a0a', 'hex'));
  const session = { fetch: async () => new Response(new Uint8Array(image)) } as unknown as Session;
  const governor = new MemoryGovernor('ultra-fast');
  try {
    const signal = new AbortController().signal;
    const sources = Array.from({ length: 5 }, (_, index) => `https://example.test/${index}.png`);
    const keys = await Promise.all(sources.map((url) => governor.loadIcon('shared', url, session, signal)));
    assert.ok(keys.every(Boolean));
    assert.ok(governor.summary.faviconBytes > memoryProfiles['epic-light'].faviconBytes);
    const privateKey = await governor.loadIcon('private-fixture', sources[0], session, signal);
    assert.notEqual(privateKey, keys[0]);
    assert.ok(governor.icon(privateKey!));
    governor.forgetProfile('private-fixture');
    assert.equal(governor.icon(privateKey!), null);
    assert.ok(governor.icon(keys[0]!));
    governor.setMode('epic-light');
    assert.ok(governor.summary.faviconBytes <= memoryProfiles['epic-light'].faviconBytes);
    assert.equal(governor.icon(keys[0]!), null);
    governor.setMode('fast');
    for (const url of sources) await governor.loadIcon('shared', url, session, signal);
    for (let index = 0; index < 3; index++) governor.samplePressure(1);
    assert.ok(governor.summary.faviconBytes <= memoryProfiles['epic-light'].faviconBytes);
    assert.equal(await governor.loadIcon('shared', 'https://example.test/not-cached.png', session, signal), null);
  } finally {
    governor.close();
    assert.equal(governor.summary.faviconEntries, 0);
  }
});

test('connection hints honor off modes, dwell, cancellation, rate, proxy, battery and pressure', async () => {
  let cost = true;
  let proxy = 'DIRECT';
  const connected: string[] = [];
  const session = {
    resolveProxy: async () => proxy,
    preconnect: ({ url, numSockets }: { url: string; numSockets: number }) => {
      assert.equal(numSockets, 1);
      connected.push(url);
    },
  } as unknown as Session;
  const owner = {};
  const governor = new MemoryGovernor('epic-light', async () => cost);
  const offer = (id: string) => governor.offerHint({ owner, key: id, origin: `https://${id}.test`, session,
    profile: 'shared', stillCurrent: () => true });
  try {
    for (let index = 0; index < 5; index++) governor.samplePressure(2);
    for (const mode of ['epic-light', 'ultra-light', 'light'] as const) {
      governor.setMode(mode);
      assert.equal(governor.canHint(), false);
      offer(mode);
    }
    governor.setMode('balanced');
    offer('cancelled');
    governor.cancelHint(owner, 'cancelled');
    governor.setMode('ultra-fast');
    offer('normal');
    await delay(205);
    assert.deepEqual(connected, ['https://normal.test']);
    offer('queued-before-playback');
    governor.setMediaActive(true);
    assert.equal(governor.mediaPriority, true);
    assert.equal(governor.canHint(), false);
    await delay(205);
    assert.deepEqual(connected, ['https://normal.test']);
    governor.setMediaActive(false);
    governor.setMode('balanced');
    offer('limited');
    await delay(475);
    assert.equal(connected.length, 1);
    governor.setMode('ultra-fast');
    proxy = 'PROXY proxy.test:8080';
    offer('proxied');
    await delay(205);
    proxy = 'DIRECT';
    cost = false;
    offer('metered');
    await delay(205);
    cost = true;
    offer('battery');
    governor.setBattery(true);
    assert.equal(governor.canHint(), false);
    governor.setBattery(false);
    for (let index = 0; index < 3; index++) governor.samplePressure(1);
    assert.equal(governor.canHint(), false);
    await delay(205);
    assert.equal(connected.length, 1);
  } finally { governor.close(); }
});

const htmlFixture = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>
<DL><p>
<DT><A HREF="https://example.test/before" ADD_DATE="1234">Åland  &amp; İzmir</A>
<DT><H3>Ελληνικά &lt; ç</H3>
<DL><p>
<DT><H3>Same</H3><DL><p><DT><A href="https://example.test/a?x=1&amp;y=2">Same</A></DL><p>
<DT><H3>Same</H3><DL><p><DT><A Href="https://example.test/b">Same</A></DL><p>
<DT><H3></H3><DL><p></DL><p>
</DL><p>
<DT><A HREF="https://example.test/after">日本語</A>
<DT><A HREF="javascript:alert(1)">unsafe</A>
<DT><A HREF="https://user:password@example.test/">embedded credentials</A>
<script>const a = '<A href="https://example.test/script">script</A>';</script>
</DL><p>`;

const chromiumFixture = JSON.stringify({
  version: 1, roots: {
    bookmark_bar: { name: 'Bar', type: 'folder', children: [
      { type: 'folder', name: 'İzmir / Åland', children: [
        { type: 'url', name: '⚓', url: 'https://example.test/a?x=1', date_added: '11644473601000000' },
      ] },
      { type: 'url', name: 'file', url: 'file:///tmp/local' },
    ] },
    other: { name: 'Other', type: 'folder', children: [] },
  },
});

test('nested HTML preserves order, Unicode, identical sibling titles, empty folders and safe URL data', () => {
  const tree = readBookmarkHtml(htmlFixture);
  assert.equal(tree.links, 4);
  assert.equal(tree.folders, 4);
  assert.equal(tree.rejected, 2);
  assert.equal(tree.nodes[0].name, 'Åland  & İzmir');
  assert.equal(tree.nodes[2].name, '日本語');
  const merged = mergeBookmarkTree(initialData(), 'shared', tree);
  const checked = validateData({ ...initialData(), bookmarks: merged.bookmarks, bookmarkFolders: merged.bookmarkFolders });
  assert.deepEqual(readBookmarkHtml(writeBookmarkHtml(checked, 'shared')).nodes, tree.nodes);
  const repeated = mergeBookmarkTree(checked, 'shared', tree);
  assert.equal(repeated.duplicates, 4);
  assert.equal(repeated.addedFolders, 0);
  assert.equal(repeated.addedLinks, 0);
  assert.ok(merged.bookmarks[1].folderId && merged.bookmarks[1].folderId !== merged.bookmarks[2].folderId);
  const tooDeep = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>' + '<H3>x</H3><DL>'.repeat(bookmarkLimits.depth + 1);
  assert.throws(() => readBookmarkHtml(tooDeep), /input limits/);
});

test('versioned Chromium shape maps the three local roots and rejects unfamiliar or malformed stores', () => {
  const tree = readChromiumBookmarkStore(chromiumFixture);
  assert.equal(tree.links, 1);
  assert.equal(tree.folders, 3);
  assert.equal(tree.rejected, 1);
  assert.deepEqual(tree.nodes[0], { kind: 'folder', name: 'Bar', children: [
    { kind: 'folder', name: 'İzmir / Åland', children: [
      { kind: 'link', name: '⚓', url: 'https://example.test/a?x=1', addedAt: 1000 },
    ] },
  ] });
  assert.throws(() => readChromiumBookmarkStore(chromiumFixture.replace('"version":1', '"version":2')), /Unsupported/);
  assert.throws(() => readChromiumBookmarkStore('{"version":1,"roots":{}}'), /Unsupported/);
  const edge = JSON.parse(chromiumFixture);
  edge.roots.workspaces_v2 = { type: 'folder', name: 'Workspaces', children: [{ name: 'Excluded workspace data' }] };
  const edgeTree = readChromiumBookmarkStore(JSON.stringify(edge), 'edge');
  assert.deepEqual(edgeTree.nodes, tree.nodes);
  assert.equal(edgeTree.rejected, 2);
  assert.throws(() => readChromiumBookmarkStore(JSON.stringify(edge), 'chrome'), /Unsupported/);
});

test('selected file operations reject reparse paths and profile writes, detect changes and verify atomic export', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sapifortis-test-bookmarks-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const resources = loadWindowsResources(path.resolve('native/sapifortis-core.node'));
  const source = path.join(root, 'Default');
  await mkdir(source);
  const store = path.join(source, 'Bookmarks');
  await writeFile(store, chromiumFixture);
  const snapshot = await inspectBookmarkSource('chrome', source, resources);
  assert.equal(await readFile(store, 'utf8'), chromiumFixture);
  const unsafe = path.join(root, 'reparse');
  await symlink(source, unsafe, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(() => inspectBookmarkSource('brave', unsafe, resources), /ordinary local/);
  await assert.rejects(() => inspectBookmarkDestination(path.join(source, 'denied.html'), resources), /outside a browser profile/);
  await writeFile(store, chromiumFixture.replace('Other', 'Updated'));
  assert.notEqual((await inspectBookmarkSource('edge', source, resources)).identity, snapshot.identity);
  const directory = path.join(root, 'exports');
  await mkdir(directory);
  const file = path.join(directory, 'bookmarks.html');
  const target = await inspectBookmarkDestination(file, resources);
  await writeBookmarkFile(target, htmlFixture, resources);
  assert.equal(await readFile(file, 'utf8'), htmlFixture);
  await assert.rejects(() => writeBookmarkFile(target, 'stale', resources), /ordinary local/);
  const existing = await inspectBookmarkDestination(file, resources);
  await assert.rejects(() => writeBookmarkFile(existing, 'unauthorized', resources, () => false), /ordinary local/);
  await writeBookmarkFile(existing, htmlFixture.replace('日本語', 'Svenska'), resources);
  assert.match(await readFile(file, 'utf8'), /Svenska/u);
});

test('nested folders and a legacy flat folder coexist in a portable vault restore', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sapifortis-test-vault-'));
  const vault = new Vault(root);
  t.after(async () => { vault.close(); await rm(root, { force: true, recursive: true, maxRetries: 4, retryDelay: 100 }); });
  const original = initialData();
  original.bookmarkFolders.push({ name: 'Legacy', profile: 'shared' });
  original.bookmarks.push({ id: 'legacy', title: 'Legacy', url: 'https://old.test/', profile: 'shared', folder: 'Legacy', addedAt: 0 });
  const merged = mergeBookmarkTree(original, 'shared', readBookmarkHtml(htmlFixture));
  const data = { ...original, bookmarks: merged.bookmarks, bookmarkFolders: merged.bookmarkFolders };
  vault.save(data);
  const archive = path.join(root, 'bookmarks.json');
  await vault.exportBackup(archive, vault.load(), ['bookmarks']);
  const candidate = await vault.readBackup(archive);
  const restored = vault.restore(candidate, original);
  assert.equal(restored.bookmarkFolders.find((folder) => folder.name === 'Legacy')?.id, undefined);
  assert.ok(restored.bookmarkFolders.some((folder) => folder.parentId));
  assert.equal(vault.loadRecovery()?.bookmarks.length, 1);
});

test('closed Chromium history is read-only, versioned, redacted, deduplicated and refuses a live WAL', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sapifortis-test-history-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const file = path.join(directory, 'History');
  const database = new DatabaseSync(file);
  database.exec(`
    CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO meta VALUES ('version','70'),('last_compatible_version','16');
    CREATE TABLE urls(id INTEGER PRIMARY KEY,url TEXT,title TEXT,hidden INTEGER);
    CREATE TABLE visits(id INTEGER PRIMARY KEY,url INTEGER,visit_time INTEGER);
    CREATE INDEX visits_time_index ON visits(visit_time);
  `);
  const urls = database.prepare('INSERT INTO urls VALUES (?,?,?,?)');
  urls.run(1, 'https://example.test/article?fixture=1#section', 'İzmir & Åland', 0);
  urls.run(2, 'https://example.test/hidden', 'Hidden fixture', 1);
  urls.run(3, 'file:///fixture', 'Unsupported fixture', 0);
  const visits = database.prepare('INSERT INTO visits VALUES (?,?,?)');
  for (let index = 1; index <= 3; index++) visits.run(index, index, 11_644_473_600_000_000n + BigInt(index * 1000));
  database.close();
  const before = await readFile(file);
  const windows = loadWindowsResources(path.resolve('native/sapifortis-core.node'));
  for (const source of ['chrome', 'edge', 'brave'] as const) {
    const result = await inspectHistorySource(source, directory, windows);
    assert.deepEqual(result.visits, [{ url: 'https://example.test/article', title: 'İzmir & Åland', visitedAt: 1 }]);
    assert.equal(result.rejected, 1);
    const merged = mergeHistory([], 'shared', result.visits);
    assert.equal(mergeHistory(merged.result, 'shared', result.visits).duplicates, 1);
    const output = path.join(directory, 'redacted.json');
    await writeFile(output, exportHistory(merged.result, 'shared'));
    assert.deepEqual((await inspectHistorySource('json', output, windows)).visits, result.visits);
  }
  assert.deepEqual(await readFile(file), before);
  await writeFile(file + '-wal', 'fixture');
  await assert.rejects(() => inspectHistorySource('chrome', directory, windows), /Transfer source: live/u);
});

test('password-file parsing accepts quoted browser CSV fields and skips duplicates and disallowed URLs', () => {
  const data = Buffer.from('name,url,username,password,note\r\n' +
    '"Fixture","https://example.test/login?fixture=yes","demo,user","sample""credential",ignored\r\n' +
    'Second,https://example.test/other,"demo,user",different,ignored\r\n' +
    'Unsafe,file:///fixture,demo,placeholder,ignored\r\n');
  const { logins, rejected } = readPasswordCsv(data);
  assert.equal(rejected, 1);
  assert.equal(logins[0].url, 'https://example.test/');
  assert.equal(logins[0].username, 'demo,user');
  assert.equal(logins[0].password, 'sample"credential');
  const merged = mergeLogins([], logins);
  assert.equal(merged.added, 1);
  assert.equal(merged.duplicates, 1);
  assert.throws(() => readPasswordCsv(Buffer.from('wrong,header\nabc,def')), /Unsupported password/);
});
