import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { BaseWindow, session, WebContentsView } from 'electron';
import type { Extension, WebContents } from 'electron';
import { ExtensionSidePanels } from '../../src/main/platform/extension-side-panel';
import type { SidePanelWindow } from '../../src/main/platform/extension-side-panel';

async function there<T>(description: string, read: () => Promise<T | undefined>) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await setTimeout(30);
  }
  throw new Error(`Side panel did not reach ${description}.`);
}

export async function verifySidePanels(root: string) {
  const folder = join(root, 'side-panel-extension');
  const otherFolder = join(root, 'other-side-panel-extension');
  await Promise.all([mkdir(folder), mkdir(otherFolder)]);
  await Promise.all([
    writeFile(join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Side panel fixture',
      version: '1.0.0', permissions: ['sidePanel'], side_panel: { default_path: 'main.html' }, action: {} })),
    writeFile(join(folder, 'main.html'), '<!doctype html><title>Global panel</title><h1>Global panel marker</h1>' +
      '<a id="outside" href="data:text/html,other-origin">Outside panel</a>'),
    writeFile(join(folder, 'specific.html'), '<!doctype html><title>Specific panel</title><h1>Tab panel marker</h1>'),
    writeFile(join(otherFolder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Other side panel',
      version: '1.0.0', permissions: ['sidePanel'], side_panel: { default_path: 'index.html' } })),
    writeFile(join(otherFolder, 'index.html'), '<!doctype html><title>Other panel</title><h1>Other panel marker</h1>'),
  ]);
  const profile = session.fromPartition('persist:side-panel-fixture');
  const separate = session.fromPartition('persist:side-panel-separate');
  const windows = new Map<number, SidePanelWindow>();
  const tabs = new Map<number, SidePanelWindow>();
  const lastPanel = new Map<number, WebContents>();
  const content = new Map<number, WebContentsView>();
  let extension: Extension | undefined;
  let otherExtension: Extension | undefined;
  const viewport = { x: 15, y: 55, width: 900, height: 600 };
  const panels = new ExtensionSidePanels({
    running: (profileId, partition, id) => profileId === 'panel-fixture' && partition === profile &&
      (id === extension?.id || id === otherExtension?.id) && Boolean(partition.extensions.getExtension(id)),
    resolveTab: (partition, id) => tabs.get(id)?.session === partition ? tabs.get(id) : undefined,
    resolveWindow: (partition, id) => windows.get(id)?.session === partition ? windows.get(id) : undefined,
    onChange: (id) => {
      const owner = windows.get(id);
      if (owner && !owner.window.isDestroyed()) content.get(id)?.setBounds(panels.layout(owner, viewport, true));
    },
    onView: (owner, contents) => lastPanel.set(owner.window.id, contents),
  });
  function addWindow(partition = profile) {
    const window = new BaseWindow({ width: 960, height: 680, show: false });
    const page = new WebContentsView({ webPreferences: { session: partition, sandbox: true, contextIsolation: true } });
    const info = { window, session: partition, profileId: partition === profile ? 'panel-fixture' : 'separate',
      activeTabId: page.webContents.id };
    window.contentView.addChildView(page);
    windows.set(window.id, info);
    tabs.set(info.activeTabId, info);
    content.set(window.id, page);
    return info;
  }
  try {
    extension = await profile.extensions.loadExtension(folder);
    otherExtension = await profile.extensions.loadExtension(otherFolder);
    const first = addWindow();
    const second = addWindow();
    const foreign = addWindow(separate);
    const caller = { owner: first, extensionId: extension.id, userGesture: false };
    const invoke = (method: string, args?: unknown, userGesture = false) =>
      panels.invoke({ ...caller, userGesture }, method, args === undefined ? [] : [args]);
    const page = content.get(first.window.id)!;
    await page.webContents.loadURL('data:text/html,<title>Ordinary fixture page</title><h1>Ordinary page marker</h1>');
    assert.deepEqual(invoke('getOptions'), { enabled: true, path: 'main.html' });
    assert.throws(() => invoke('open', { windowId: first.window.id }), /user gesture/);
    assert.throws(() => invoke('open', { windowId: second.window.id }, true), /another browser/);
    assert.throws(() => invoke('open', { windowId: foreign.window.id }, true), /outside/);
    assert.throws(() => invoke('close', {}), /Provide a browser tab or window ID/);
    assert.throws(() => invoke('close', { windowId: foreign.window.id }), /outside/);
    assert.throws(() => invoke('close', { tabId: first.activeTabId, windowId: second.window.id }), /outside/);
    assert.throws(() => invoke('setOptions', { path: '../main.html' }), /extension-local/);
    assert.throws(() => invoke('setOptions', { path: 'missing.html' }), /does not exist/);
    assert.deepEqual(invoke('getOptions'), { enabled: true, path: 'main.html' });

    invoke('open', { windowId: first.window.id }, true);
    const global = await there('the real global extension page', async () => {
      const panel = lastPanel.get(first.window.id);
      return panel?.getTitle() === 'Global panel' ? panel : undefined;
    });
    assert.equal(global.getURL(), `chrome-extension://${extension.id}/main.html`);
    assert.equal(global.session, page.webContents.session);
    assert.equal(await global.executeJavaScript('document.querySelector("h1").textContent'), 'Global panel marker');
    assert.equal(await page.webContents.executeJavaScript('document.querySelector("h1").textContent'), 'Ordinary page marker');
    assert.deepEqual(await global.executeJavaScript('[typeof process, typeof require, typeof Buffer]'),
      ['undefined', 'undefined', 'undefined']);
    const panelView = first.window.contentView.children.find((view) => view instanceof WebContentsView && view.webContents === global)!;
    assert.ok(panelView.getVisible());
    assert.ok(page.getBounds().x + page.getBounds().width < panelView.getBounds().x);
    assert.equal(panelView.getBounds().width, 288);
    assert.equal(panels.layout(first, viewport, true, 600).width, 290);
    assert.equal(panelView.getBounds().width, 600);
    assert.equal(panels.layout(first, viewport, true, 1000).width, 270);
    assert.equal(panelView.getBounds().width, 620);
    assert.equal(panels.layout(first, viewport, true, 600, true).width, 520);
    assert.equal(panelView.getBounds().width, 370);
    assert.equal(panels.layout(first, { ...viewport, width: 1600 }, true, 1400).width, 390);
    assert.equal(panelView.getBounds().width, 1200);
    assert.deepEqual(panels.layout(first, viewport, true), page.getBounds());
    assert.equal(panelView.getBounds().width, 288);
    assert.equal(panels.state(second), undefined);
    assert.equal(first.window.isVisible(), false);
    assert.throws(() => invoke('close', { tabId: first.activeTabId }), /tab-specific/);
    panels.invoke({ ...caller, extensionId: otherExtension.id }, 'close', [{ windowId: first.window.id }]);
    assert.equal(panels.state(first)?.extensionId, extension.id);
    await global.executeJavaScript('document.querySelector("#outside").click()');
    assert.match(global.getURL(), /^chrome-extension:\/\//);

    invoke('setOptions', { tabId: first.activeTabId, path: 'specific.html' });
    assert.deepEqual(invoke('getOptions', { tabId: first.activeTabId }),
      { tabId: first.activeTabId, enabled: true, path: 'specific.html' });
    invoke('open', { tabId: first.activeTabId }, true);
    const specific = await there('the real tab-specific extension page', async () => {
      const panel = lastPanel.get(first.window.id);
      return panel?.getTitle() === 'Specific panel' ? panel : undefined;
    });
    assert.notEqual(specific.id, global.id);
    assert.equal(await specific.executeJavaScript('document.querySelector("h1").textContent'), 'Tab panel marker');
    assert.equal(panels.state(first)?.tabId, first.activeTabId);
    assert.equal(panelView.getVisible(), false);
    assert.deepEqual(panels.layout(first, viewport, false), viewport);
    assert.equal(panels.state(first)?.visible, false);
    assert.ok(panels.layout(first, viewport, true).width < viewport.width);

    const alternate = new WebContentsView({ webPreferences: { session: profile, sandbox: true } });
    first.window.contentView.addChildView(alternate);
    const tabId = first.activeTabId;
    try {
      first.activeTabId = alternate.webContents.id;
      tabs.set(first.activeTabId, first);
      assert.ok(panels.layout(first, viewport, true).width < viewport.width);
      assert.equal(panels.state(first)?.tabId, undefined);
      assert.ok(panelView.getVisible());
      assert.throws(() => invoke('open', { tabId }, true), /another browser/);
      invoke('setOptions', { tabId: first.activeTabId, enabled: false });
      assert.equal(panels.state(first), undefined);
      assert.deepEqual(panels.layout(first, viewport, true), viewport);
    } finally {
      panels.forgetTab(profile, first.activeTabId);
      tabs.delete(first.activeTabId);
      first.window.contentView.removeChildView(alternate);
      alternate.webContents.close({ waitForBeforeUnload: false });
      first.activeTabId = tabId;
    }
    panels.layout(first, viewport, true);
    assert.equal(panels.state(first)?.tabId, tabId);
    invoke('setPanelBehavior', { openPanelOnActionClick: true });
    assert.deepEqual(invoke('getPanelBehavior'), { openPanelOnActionClick: true });
    assert.equal(panels.actionClick(first, extension.id), true);
    assert.equal(panels.state(first), undefined);
    assert.equal(panels.actionClick(first, extension.id), true);
    assert.equal(panels.state(first)?.tabId, tabId);
    invoke('close', { windowId: first.window.id });
    assert.equal(panels.state(first)?.tabId, tabId);
    invoke('close', { tabId, windowId: first.window.id });
    invoke('close', { tabId });
    assert.equal(panels.state(first), undefined);

    panels.openFromChrome(second, otherExtension.id);
    invoke('close', { windowId: second.window.id });
    assert.equal(panels.state(second)?.extensionId, otherExtension.id);
    panels.openFromChrome(second, extension.id);
    invoke('close', { windowId: second.window.id });
    invoke('close', { windowId: second.window.id });
    assert.equal(panels.state(second), undefined);
    panels.openFromChrome(second, extension.id);
    assert.equal(panels.state(second)?.extensionId, extension.id);
    panels.revoke(first.profileId, profile, extension.id);
    assert.equal(panels.state(first), undefined);
    assert.equal(panels.state(second), undefined);
    assert.deepEqual(content.get(second.window.id)?.getBounds(), viewport);
    assert.equal(second.window.isVisible(), false);
    return { engine: process.versions.electron, chromium: process.versions.chrome,
      checks: ['real extension DOM and native side-by-side bounds', 'profile and gesture scope',
        'dynamic HTML and tab scope', 'chrome action behavior', 'contextual and window close ownership',
        'unload and layout restoration'] };
  } finally {
    panels.dispose();
    if (extension) profile.extensions.removeExtension(extension.id);
    if (otherExtension) profile.extensions.removeExtension(otherExtension.id);
    for (const page of content.values()) {
      if (!page.webContents.isDestroyed()) page.webContents.close({ waitForBeforeUnload: false });
    }
    for (const { window } of windows.values()) if (!window.isDestroyed()) window.destroy();
  }
}
