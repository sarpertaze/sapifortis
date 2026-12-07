import assert from 'node:assert/strict';
import test from 'node:test';
import { ResearchGateway, type GatewayInput } from '../src/main/research/gateway';
import { defaultResearchPreferences } from '../src/shared/research';

const endpoint = 'https://freeserp.ai/api.php';
const lookedUpAt = '2026-12-07T10:00:00.000Z';
const preferences = { ...defaultResearchPreferences, mode: 'manual', provider: 'freeserp', maxSources: 3, maxRequests: 1 } as const;

function lookup(overrides: Partial<GatewayInput> = {}): GatewayInput {
  return { preferences, input: { explicit: true, depth: 'quick' }, query: 'orbital mechanics', language: 'en-US', privateWindow: false,
    signal: AbortSignal.timeout(5_000), current: () => true, ...overrides };
}

test('FreeSerp Global sends one keyless fixed search and preserves date provenance in metadata', async () => {
  const urls: string[] = [];
  const search = new ResearchGateway(async (url, format, _signal, authorize, key) => {
    authorize();
    assert.equal(key, undefined);
    assert.equal(format, 'json');
    assert.equal(url.origin + url.pathname, endpoint);
    assert.deepEqual([...url.searchParams.keys()].sort(), ['index', 'q', 'size']);
    assert.equal(url.searchParams.get('index'), 'web');
    assert.equal(url.searchParams.get('q'), 'orbital mechanics');
    assert.equal(url.searchParams.get('size'), '5');
    urls.push(url.href);
    return JSON.stringify({ ok: true, index: 'web', results: [
      { title: '<b>Reference orbit</b>', url: 'https://science.example.org/orbit', snippet: 'Orbit evidence <script>hidden</script>',
        published_at: '2024-02-29', crawled_at: '2025-05-14', source: { captured_at: '2025-05-15', index: 'FreeSerp Global' } },
      { title: 'Duplicate', url: 'https://science.example.org/orbit#overview', snippet: 'same canonical URL' },
      { title: 'Capture only', url: 'https://observatory.example.org/notes', snippet: 'Separate source', source: { captured_at: '2025-07-01' },
        published_at: '2025-02-30', site: { went_live: '2020-08-09' } },
      { title: 'Invalid source', url: 'https://127.0.0.1/private', snippet: 'discard', published_at: '2025-12-01' },
      { title: 'No dates', url: 'https://docs.example.org/other', snippet: 'Keep metadata only',
        site: { went_live: '2023-01-02' }, source: { captured_at: 'invalid' } },
      { title: 'Exceeds the requested provider count', url: 'https://extra.example.org/other', snippet: 'discard' },
    ] });
  }, () => Date.parse(lookedUpAt));
  const report = await search.run(lookup({ preferences: { ...preferences, maxSources: 5 }, input: { explicit: true, depth: 'standard' },
    braveKey: 'BSA_TEST_ONLY_NOT_FOR_FREESERP_2026' }));
  assert.equal(urls.length, 1);
  assert.equal(report.requestCount, 1);
  assert.deepEqual(report.sources.map(({ title, status, provider, publishedAt, crawledAt, retrievedAt }) =>
    ({ title, status, provider, publishedAt, crawledAt, retrievedAt })), [
    { title: 'Reference orbit', status: 'metadata', provider: 'freeserp', publishedAt: '2024-02-29', crawledAt: '2025-05-14', retrievedAt: lookedUpAt },
    { title: 'Capture only', status: 'metadata', provider: 'freeserp', publishedAt: undefined, crawledAt: undefined, retrievedAt: lookedUpAt },
    { title: 'No dates', status: 'metadata', provider: 'freeserp', publishedAt: undefined, crawledAt: undefined, retrievedAt: lookedUpAt },
  ]);
  assert.equal(report.sources[0]?.excerpt, 'Orbit evidence');
});

test('FreeSerp Global rejects other API indexes, mistyped success and invalid envelope results', async () => {
  const result = { title: 'Should not be attributed to Global', url: 'https://science.example.org/wrong', snippet: 'discard' };
  for (const envelope of [
    { ok: true, index: 'sites', results: [result] },
    { ok: true, index: 'multi', results: [result] },
    { ok: false, index: 'web', results: [result] },
    { ok: 'true', index: 'web', results: [result] },
    { ok: true, index: 'web', results: { result } },
    { ok: true, results: [result] },
  ]) {
    const gate = new ResearchGateway(async () => JSON.stringify(envelope));
    const report = await gate.run(lookup());
    assert.equal(report.requestCount, 1);
    assert.deepEqual(report.sources, []);
    assert.match(report.issues.join(' '), /invalid FreeSerp Global response/u);
  }
});

test('FreeSerp respects Offline mode, profile privacy, consent and bounded Light lookup', async () => {
  const requests: URL[] = [];
  const gate = new ResearchGateway(async url => {
    requests.push(url);
    return JSON.stringify({ ok: true, index: 'web', results: [{ title: 'Bounded lookup', url: 'https://science.example.org/orbit' }] });
  });
  assert.equal(defaultResearchPreferences.mode, 'offline');
  for (const overrides of [
    { preferences: { ...defaultResearchPreferences } },
    { privateWindow: true },
    { input: { explicit: false, depth: 'quick' } },
    { preferences: { ...preferences, mode: 'permission' }, approve: async () => false },
  ] satisfies Partial<GatewayInput>[]) assert.equal((await gate.run(lookup(overrides))).requestCount, 0);
  assert.equal(requests.length, 0);
  const report = await gate.run(lookup({ quickLookup: true, preferences: { ...preferences, mode: 'permission' }, approve: async () => true }));
  assert.equal(report.sources.length, 1);
  assert.equal(report.sources[0]?.status, 'metadata');
  assert.equal(report.requestCount, 1);
  assert.equal(requests[0]?.searchParams.get('size'), '1');
});
