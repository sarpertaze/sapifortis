import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectGroups, moveTab, setMembership, styleTabs } from '../../src/main/platform/tab-groups';
import { blankTab, storedTab, loadArrangement } from '../../src/main/platform/workspaces';
import { downloadPercent } from '../../src/renderer/logic';

test('group changes preserve order, metadata, colors and active identity', () => {
  const a = blankTab(), b = blankTab(), c = blankTab(), d = blankTab();
  const tabs = [a,b,c,d];
  styleTabs(tabs, a, { group: 'A', color: 'Blue' });
  setMembership(tabs, c, 'A');
  assert.deepEqual(tabs, [a,c,b,d]);
  assert.equal(c.tabColor, 'Blue');
  styleTabs(tabs, c, { group: 'Arşiv', color: 'Pink', rename: true });
  assert.equal(a.group, 'Arşiv');
  assert.equal(a.tabColor, 'Pink');
  moveTab(tabs, d, 1);
  assert.equal(d.group, 'Arşiv');
  moveTab(tabs, d, 3);
  assert.equal(d.group, undefined);
  assert.deepEqual(collectGroups([a,b,c,d]), [a,c,b,d]);
  const saved = { tabs: tabs.map(storedTab), activeId: c.id, vertical: true, recent: [] };
  const restored = loadArrangement({ get: () => saved } as unknown as Parameters<typeof loadArrangement>[0], 'fixture');
  assert.equal(restored.activeId, c.id);
  assert.equal(restored.tabs[1].tabColor, 'Pink');
  assert.equal(restored.tabs[1].group, 'Arşiv');
  assert.throws(() => styleTabs(tabs, b, { group: '', color: 'invalid' }));
  setMembership(tabs, a, undefined);
  assert.equal(a.group, undefined);
  assert.equal(c.group, 'Arşiv');
});

test('download percent uses real totals and reserves 100 for completed files', () => {
  assert.equal(downloadPercent('downloading', 10, 0), undefined);
  assert.equal(downloadPercent('downloading', 1, 2), 50);
  assert.equal(downloadPercent('paused', 9, 10), 90);
  assert.equal(downloadPercent('downloading', 100, 100), 99);
  assert.equal(downloadPercent('completed', 0, 0), 100);
});
