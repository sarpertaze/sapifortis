import assert from 'node:assert/strict';
import test from 'node:test';
import { ResearchGateway, researchPrompt, type GatewayInput } from '../src/main/research/gateway';
import { defaultResearchPreferences } from '../src/shared/research';

const endpoint = 'https://puri.li/api/search';
const preferences = { ...defaultResearchPreferences, provider: 'purili', mode: 'manual', maxSources: 2, maxRequests: 1 } as const;

function query(overrides: Partial<GatewayInput> = {}): GatewayInput {
  return { input: { explicit: true, depth: 'quick' }, preferences, query: 'orbital mechanics', privateWindow: false, language: 'en-US',
    current: () => true, signal: AbortSignal.timeout(5_000), ...overrides };
}

test('Purili sends one credential-free search and retains only bounded organic metadata', async () => {
  const requests: string[] = [];
  const gate = new ResearchGateway(async (url, format, _signal, authorize, credential) => {
    authorize();
    assert(credential === undefined);
    assert.equal(format, 'json');
    assert.equal(url.origin + url.pathname, endpoint);
    assert.equal(url.searchParams.get('q'), 'orbital mechanics');
    assert.equal(url.searchParams.get('page'), '1');
    assert([...url.searchParams.keys()].every(key => ['q', 'page'].includes(key)));
    requests.push(url.origin + url.pathname);
    return JSON.stringify({ results: [
      { title: 'Reference orbit', url: 'https://science.example.org/orbit', description: '<strong>Readable metadata</strong><script>hidden snippet content</script>',
        favicon: '/api/favicon?host=science.example.org', context: '/api/context?url=hidden' },
      { title: 'Duplicate', url: 'https://science.example.org/orbit#section', description: 'same source' },
      { title: 'Unsafe URL', url: 'https://127.0.0.1/private', description: 'discard' },
      { title: 'Second reference', url: 'https://papers.example.org/model', description: 'Independent source' },
      { title: 'Exceeds source budget', url: 'https://third.example.org/model', description: 'discard' },
    ], total: 10_000, hasNext: true });
  });
  const report = await gate.run(query());
  assert.deepEqual(requests, [endpoint]);
  assert.equal(report.requestCount, 1);
  assert.deepEqual(report.sources.map(({ title, provider, status, excerpt }) => ({ title, provider, status, excerpt })), [
    { title: 'Reference orbit', provider: 'purili', status: 'metadata', excerpt: 'Readable metadata' },
    { title: 'Second reference', provider: 'purili', status: 'metadata', excerpt: 'Independent source' },
  ]);
  assert.match(report.issues.join(' '), /Only provider metadata/u);
  assert.doesNotMatch(researchPrompt(report), /favicon|hidden snippet content|Exceeds source budget/u);
});

test('Purili keeps Offline and denied modes disconnected and stops at the configured request budget', async () => {
  const calls: string[] = [];
  const gate = new ResearchGateway(async url => {
    calls.push(url.origin + url.pathname);
    throw new Error('The provider is rate-limited');
  });
  for (const overrides of [
    { preferences: { ...preferences, mode: 'offline' } },
    { privateWindow: true },
    { preferences: { ...preferences, mode: 'permission' }, approve: async () => false },
    { input: { explicit: false, depth: 'quick' } },
  ] satisfies Partial<GatewayInput>[]) {
    assert.equal((await gate.run(query(overrides))).requestCount, 0);
  }
  assert.equal((await gate.run(query())).requestCount, 1);
  assert.deepEqual(calls, [endpoint]);
});
