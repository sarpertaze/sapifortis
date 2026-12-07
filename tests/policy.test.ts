import assert from 'node:assert/strict';
import test from 'node:test';
import { address, internalRoute, originOf, parseAction, parseLayout, subframeAllowed, terminal, webUrl } from '../src/main/policy';
import { httpException, preferredHttps } from '../src/shared/http-navigation';
import { riskyExtension } from '../src/main/download-signature';

test('address parsing distinguishes search, HTTP origins and privileged schemes', () => {
  assert.equal(address('  arXiv papers  ', 'duckduckgo'), 'https://duckduckgo.com/?q=arXiv%20papers');
  assert.equal(address('pubmed.ncbi.nlm.nih.gov', 'duckduckgo'), 'https://pubmed.ncbi.nlm.nih.gov/');
  assert.equal(address('localhost:9000/study', 'google'), 'http://localhost:9000/study');
  assert.equal(originOf('https://example.test/path?q=a'), 'https://example.test');
  for (const value of ['file:///sample.txt', 'mailto:a@example.test', 'sapifortis://app/', 'javascript:void(0)', 'custom:example', 'https://x@y.test', 'https://example.test/\n']) {
    assert.equal(webUrl(value), null, value);
  }
  assert.equal(subframeAllowed('about:srcdoc'), true);
  assert.equal(subframeAllowed('sapifortis://app/renderer.html'), false);
});

test('HTTPS upgrade preserves paths, limits HTTP exceptions to exact origins and supports loopback', () => {
  const exception = httpException('http://device.test:8080');
  assert.equal(exception, 'http://device.test:8080');
  assert.equal(httpException('http://device.test:8080/form'), null);
  assert.equal(httpException('http://name@device.test'), null);
  assert.equal(preferredHttps('http://device.test:8080/page?q=1', 'only', [exception!]), null);
  assert.equal(preferredHttps('http://device.test:8081/page?q=1', 'prefer', [exception!]), 'https://device.test:8081/page?q=1');
  assert.equal(preferredHttps('http://[::1]:8080/', 'only', []), null);
  assert.equal(preferredHttps('http://localhost.bad.test/', 'only', []), 'https://localhost.bad.test/');
  assert.equal(preferredHttps('http://device.test/', 'off', []), null);
});

test('download warnings include executable, installer and script extensions', () => {
  assert.equal(riskyExtension('setup.EXE'), 'exe');
  assert.equal(riskyExtension('readme.pdf.cmd'), 'cmd');
  assert.equal(riskyExtension('package.msix'), 'msix');
  assert.equal(riskyExtension('notes.pdf'), undefined);
});

test('browser-native commands use approved typed actions', () => {
  assert.deepEqual(terminal('/workspace AI Research', 'duckduckgo', [{ id: 'research', name: 'AI Research' }]),
    { type: 'workspace:select', id: 'research' });
  assert.deepEqual(terminal('theme nordic light', 'google', []), { type: 'settings', patch: { theme: 'nordic' } });
  assert.deepEqual(terminal('/history', 'google', []), { type: 'panel', panel: 'history' });
  assert.equal(terminal('/unknown-command', 'google', []), null);
  assert.equal(terminal('open file:///sample.txt', 'google', []), null);
});

test('browser IPC parsers reject malformed payloads and viewport sizes', () => {
  assert.deepEqual(parseAction({ type: 'workspace:create', name: 'Research', isolated: false }),
    { type: 'workspace:create', name: 'Research', isolated: false });
  for (const action of [{ type: 'arbitrary' }, { type: 'navigate', input: 'a'.repeat(8193) }, { type: 'tabs:select', id: '../other' },
    { type: 'privacy:toggle', enabled: 'yes' }, { type: 'notes', text: undefined }, { type: 'panel', panel: 'file' }]) {
    assert.equal(parseAction(action), null);
  }
  assert.equal(parseLayout({ x: 0, y: 0, width: Infinity, height: 5 }), null);
  assert.deepEqual(parseLayout({ x: 0, y: 84, width: 100, height: 200 }), { x: 0, y: 84, width: 100, height: 200 });
});

test('revision actions admit only known internal routes, locales, model IDs and research scope', () => {
  assert.equal(internalRoute('sapifortis://ai/models'), 'ai-models');
  assert.equal(internalRoute('sapifortis://settings/languages/'), 'languages');
  assert.equal(internalRoute('sapifortis://ai/models?source=untrusted'), undefined);
  assert.equal(webUrl('sapifortis://ai/models'), null);
  assert.notEqual(parseAction({ type: 'language:select', locale: 'zh-CN' }), null);
  assert.equal(parseAction({ type: 'language:remove', locale: 'tr' }), null);
  assert.equal(parseAction({ type: 'settings', patch: { displayLocale: 'ar' } }), null);
  assert.equal(parseAction({ type: 'ai:model', id: 'local-../../outside', operation: 'load' }), null);
  assert.equal(parseAction({ type: 'ai:researchSettings', patch: { provider: 'searxng', endpoint: 'https://name@search.example.test/search' } }), null);
  assert.equal(parseAction({ type: 'ai:researchSettings', patch: { maxRequests: 6 } }), null);
  assert.equal(parseAction({ type: 'ai:run', requestId: 'check', task: 'writing', prompt: 'Draft', web: { explicit: true, depth: 'quick' } }), null);
  assert.equal(parseAction({ type: 'ai:run', requestId: 'check', task: 'research', prompt: 'Study',
    web: { explicit: false, depth: 'quick', approvedUrl: 'https://example.test/guide' } }), null);
});
