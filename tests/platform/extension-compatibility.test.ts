import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeExtensionCompatibility } from '../../src/main/platform/extension-compatibility';
import { readExtensionManifest } from '../../src/main/platform/extension-manifest';

function packageWith(manifest: Record<string, unknown>, scripts: [string, Buffer][] = []) {
  return new Map([['manifest.json', Buffer.from(JSON.stringify({ name: 'Fixture', version: '1.2.3', ...manifest }))], ...scripts]);
}

test('compatibility keeps declared permissions, retained scopes and observed methods separate', () => {
  const code = [
    'chrome.tabs.query({ active: true }); chrome.contextMenus.create({ id: "one", title: "Sample" });',
    'globalThis.browser?.tabs?.getCurrent?.(); chrome.tabs.get(1); chrome.storage.sync.get("one");',
    'browser.sidePanel.open({ tabId: 1 }); chrome.tabs.someUnpublishedMethod();',
    'chrome.contextMenus.onClicked.addListener(() => {});',
    'chrome.runtime.onMessage.addListener(() => {}); chrome.windows.onFocusChanged.addListener(() => {});',
    'chrome.webNavigation.getAllFrames({}); chrome.downloads.onChanged.addListener(() => {}); chrome.downloads.open(1);',
    'chrome.runtime.connectNative("fixture.host"); chrome.offscreen.createDocument({});',
    'chrome.history.search({ text: "" }); chrome.history.getVisits({});',
    '// chrome.bookmarks.remove("made-up");',
    'const description = "chrome.debugger.attach()";',
    'const re = /=example chrome.identity.getAuthToken()/;',
    'const template = `chrome.tabs.remove() ${`chrome.sidePanel.close()`}`;',
    'other.chrome.tabs.create({});',
  ].join('\n');
  const files = packageWith({ manifest_version: 3, minimum_chrome_version: '156.0.8078.130',
    permissions: ['tabs', 'contextMenus', 'nativeMessaging', 'toString', 'offscreen'], optional_permissions: ['history', 'downloads.open'],
    host_permissions: ['<all_urls>'], optional_host_permissions: ['https://reader.example/*'],
    background: { service_worker: 'worker.js', type: 'module' },
    content_scripts: [{ matches: ['https://chat.example/*'], exclude_matches: ['https://chat.example/restricted/*'],
      include_globs: ['*special*'], exclude_globs: ['*excluded*'], run_at: 'document_start', world: 'MAIN', all_frames: true,
      match_about_blank: true, match_origin_as_fallback: true, js: ['script.js'] }],
    externally_connectable: { matches: ['https://allow.example/*'], ids: ['*'], accepts_tls_channel_id: true },
    oauth2: { client_id: 'omit-this-identifier', scopes: ['email'] },
    mime_types_handler: { 'application/pdf': { handler_url: 'viewer.html', can_embed: false } },
    web_accessible_resources: [{ resources: ['asset.js'], matches: ['https://allow.example/*'], use_dynamic_url: true }],
    chrome_settings_overrides: { search_provider: {} },
    declarative_net_request: { rule_resources: [{ id: 'default', enabled: true, path: 'rules.json' }] },
  }, [['worker.js', Buffer.from(code)], ['script.js', Buffer.from('')], ['too-large.js', Buffer.alloc(4 * 1024 * 1024 + 1)],
    ['bad-encoding.js', Buffer.from([0xff, 0xfe])]]);

  const manifest = readExtensionManifest(files);
  const adapters = ['history', 'contextMenus', 'tabs', 'sidePanel', 'windows', 'webNavigation', 'downloads'] as const;
  const report = analyzeExtensionCompatibility(manifest, files, { adapters });
  assert.equal(report.meetsMinimumChrome, false);
  assert.equal(report.runtimeVerified, false);
  assert.deepEqual(report.permissions.requiredHosts, ['<all_urls>']);
  assert.deepEqual(report.permissions.optionalHosts, ['https://reader.example/*']);
  assert.deepEqual(report.contentScripts[0], { matches: ['https://chat.example/*'], excludes: ['https://chat.example/restricted/*'],
    includeGlobs: ['*special*'], excludeGlobs: ['*excluded*'], runAt: 'document_start', world: 'MAIN', allFrames: true,
    matchAboutBlank: true, matchOriginAsFallback: true });
  assert.deepEqual(report.external, { declared: true, matches: ['https://allow.example/*'], ids: ['*'], acceptsTlsChannelId: true });
  assert.deepEqual(report.declarations.oauthScopes, ['email']);
  assert.equal(JSON.stringify(report).includes('omit-this-identifier'), false);
  assert.deepEqual(report.declarations.mimeHandlers, [{ mime: 'application/pdf', handlerUrl: 'viewer.html', canEmbed: false }]);
  assert.deepEqual(report.declarations.declarativeRules, [{ id: 'default', enabled: true }]);
  assert.deepEqual(report.declarations.webAccessibleResources, [{ matches: ['https://allow.example/*'], extensionIds: [], dynamic: true, resourceCount: 1 }]);
  const status = (id: string, scope = 'observed') => report.requirements.find((row) => row.id === id && row.scope === scope)?.status;
  assert.equal(status('contextMenus', 'required'), 'adapter-partial');
  assert.equal(status('toString', 'required'), 'unknown');
  assert.equal(status('offscreen', 'required'), 'unknown');
  assert.equal(status('tabs.query'), 'adapter-partial');
  assert.equal(status('tabs.get'), 'adapter-partial');
  assert.equal(status('storage.sync.get'), 'stock-documented');
  assert.equal(status('tabs.getCurrent'), 'adapter-partial');
  assert.equal(status('contextMenus.onClicked'), 'adapter-partial');
  assert.equal(status('runtime.onMessage'), 'stock-documented');
  assert.equal(status('sidePanel.open'), 'adapter-partial');
  assert.equal(status('windows.onFocusChanged'), 'adapter-partial');
  assert.equal(status('webNavigation.getAllFrames'), 'adapter-partial');
  assert.equal(status('downloads.onChanged'), 'adapter-partial');
  assert.equal(status('downloads.open'), 'native-required');
  assert.equal(status('history.search'), 'adapter-partial');
  assert.equal(status('history.getVisits'), 'unknown');
  assert.equal(status('tabs.someUnpublishedMethod'), 'unknown');
  assert.equal(status('runtime.connectNative'), 'native-required');
  assert.equal(status('offscreen.createDocument'), 'unknown');
  assert.equal(status('mime_types_handler', 'declared'), 'native-required');
  assert.deepEqual(report.sourceObservations.find((entry) => entry.id === 'tabs.query'), { id: 'tabs.query', files: ['worker.js'], count: 1 });
  assert.ok(report.requirements.filter((row) => row.scope === 'observed').every((row) => row.evidence === 'source'));
  for (const id of ['bookmarks.remove', 'debugger.attach', 'identity.getAuthToken', 'tabs.remove', 'sidePanel.close', 'tabs.create']) {
    assert.equal(status(id), undefined, id);
  }
  assert.equal(report.scan.truncated, true);
  assert.equal(report.scan.filesSkipped, 2);
  assert.equal(report.scan.filesScanned, 2);
  assert.deepEqual(report, analyzeExtensionCompatibility(manifest, new Map([...files].reverse()), {
    adapters: [...adapters].reverse(),
  }));
  const baseline = analyzeExtensionCompatibility(manifest, files).requirements.filter(({ kind }) => kind === 'api-call');
  assert.equal(baseline.find(({ id }) => id === 'tabs.query')?.status, 'stock-documented');
  assert.equal(baseline.find(({ id }) => id === 'tabs.get')?.status, 'unknown');
});

test('compatibility recognizes legacy host declarations and a private or unverified target', () => {
  const files = packageWith({ manifest_version: 2, minimum_chrome_version: '116',
    permissions: ['storage', 'https://example.org/*'], optional_permissions: ['https://other.example/*'],
    web_accessible_resources: ['style.css'], incognito: 'not_allowed' });
  const manifest = readExtensionManifest(files);
  const report = analyzeExtensionCompatibility(manifest, files, { privateMode: true });
  assert.equal(report.meetsMinimumChrome, true);
  assert.equal(report.declarations.incognito, 'not_allowed');
  assert.deepEqual(report.permissions.requiredHosts, ['https://example.org/*']);
  assert.deepEqual(report.permissions.optionalHosts, ['https://other.example/*']);
  assert.deepEqual(report.declarations.webAccessibleResources[0].matches, ['<all_urls>']);
  assert.ok(report.requirements.every((row) => row.status === 'profile-restricted'));
  const fallback = analyzeExtensionCompatibility(manifest, undefined, { electron: '46.0.0' });
  assert.equal(fallback.declarations.readable, false);
  assert.equal(fallback.minimumChromeVersion, null);
  assert.equal(fallback.scan.available, false);
  assert.equal(fallback.requirements.find((row) => row.id === 'storage')?.status, 'unknown');
});
