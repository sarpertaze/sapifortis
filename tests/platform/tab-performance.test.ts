import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { WebContents } from 'electron';
import { AutomaticTabPerformance, backgroundGraceMs, processMemory } from '../../src/main/platform/tab-performance';

function fixture() {
  let attached = false;
  let pid = 123;
  let shared = false;
  let size = 48_000;
  const commands: string[] = [];
  const client = Object.assign(new EventEmitter(), {
    isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
    async sendCommand(method: string, options: {state: string}) {
      assert.equal(method, 'Page.setWebLifecycleState');
      commands.push(options.state);
    },
  });
  const page = {
    debugger: client, isDestroyed: () => false, isLoadingMainFrame: () => false, isDevToolsOpened: () => false,
    getBackgroundThrottling: () => true,
    getOSProcessId: () => pid, isCurrentlyAudible: () => false, isBeingCaptured: () => false,
  } as unknown as WebContents;
  const tab = { id: 'one', url: 'https://study.test/article', title: 'Article', pinned: false, playing: false,
    access: {granted: new Set<string>(), pending: false}, isolated: '', view: { webContents: page } };
  const owner = { profileId: 'student', privateMode: false, activeId: 'two', splitId: '', closed: false,
    switching: false, tabs: [tab], parked: new Map() };
  const saved = new Map<string, unknown>();
  const manager = new AutomaticTabPerformance(saved, () => [owner], () =>
    processMemory([{pid, memory: {workingSetSize: size}}], shared ? [page, page] : [page]));
  manager.layout(owner);
  const now = Date.now() + backgroundGraceMs;
  return { manager, owner, tab, now, commands, saved, client, row: async () => (await manager.report(owner, {})).tabs[0],
    setMemory(value: number, multiple = false, id = pid) { size = value; shared = multiple; pid = id; } };
}

test('only idle background tabs sleep, and foreground and keep-active changes wake immediately', async t => {
  const { manager, owner, now, commands, row, saved, tab } = fixture();
  t.after(() => manager.dispose());
  await manager.tick(now - 2000);
  assert.equal((await row()).state, 'background');
  await manager.tick(now + 1);
  assert.equal((await row()).state, 'sleeping');
  assert.deepEqual(commands, ['frozen']);
  const keep = {keep: true, site:'study.test', id:tab.id};
  await manager.report(owner, keep);
  assert.deepEqual(commands, ['frozen', 'active']);
  assert.deepEqual(saved.get('keep-active:student'), ['study.test']);
  assert.equal((await row()).reason, 'kept');
  owner.profileId = 'other';
  assert.equal((await row()).kept, false);
  await manager.tick(now + backgroundGraceMs);
  owner.splitId = tab.id;
  manager.layout(owner);
  await manager.tick(now + 2 * backgroundGraceMs);
  assert.equal((await row()).state, 'active');
  assert.deepEqual(commands, ['frozen', 'active', 'frozen', 'active']);
  await assert.rejects(manager.report(owner, {...keep, site: 'unknown.test'}));
  tab.isolated = 'temporary';
  await assert.rejects(manager.report(owner, keep));
  tab.isolated = '';
  owner.privateMode = true;
  await assert.rejects(manager.report(owner, keep));
  assert.deepEqual((await manager.report(owner, {})).keptSites, []);
  assert.equal(saved.size, 1);
});

test('playing media, device capture, pinned and debugged pages stay awake', async t => {
  const { manager, now, commands, row, tab, client } = fixture();
  t.after(() => manager.dispose());
  tab.playing = true;
  await manager.tick(now);
  assert.equal((await row()).reason, 'media');
  tab.playing = false;
  tab.access.granted.add('camera');
  await manager.tick(now + backgroundGraceMs);
  assert.equal((await row()).reason, 'capture');
  tab.access.granted.clear();
  tab.pinned = true;
  await manager.tick(now + 2 * backgroundGraceMs);
  assert.equal((await row()).reason, 'pinned');
  tab.pinned = false;
  client.attach();
  await manager.tick(now + 3 * backgroundGraceMs);
  assert.equal((await row()).reason, 'tools');
  assert.deepEqual(commands, []);
  assert.equal(client.isAttached(), true);
});

test('report signed measured working set change only for matching, exclusive renderer processes', async t => {
  for (const [kb, shared, pid, expected] of [
    [39_000, false, 123, 9000], [51_000, false, 123, -3000],
    [12_000, true, 123, undefined], [12_000, false, 125, undefined],
  ] as const) {
    const {manager, row, now, setMemory} = fixture();
    t.after(() => manager.dispose());
    await manager.tick(now + 1);
    setMemory(kb, shared, pid);
    await manager.tick(now + 1000);
    assert.equal((await row()).reductionKiB, undefined);
    await manager.tick(now + 6000);
    assert.equal((await row()).reductionKiB, expected);
    assert.equal((await row()).shared, shared);
  }
});
