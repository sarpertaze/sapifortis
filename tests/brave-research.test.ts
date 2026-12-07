import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { ResearchGateway, researchPrompt, type GatewayInput } from '../src/main/research/gateway';
import { researchHeaders, verifyResearchResponse } from '../src/main/research/transport';
import { defaultResearchPreferences } from '../src/shared/research';

// Deliberately fake and never sent to the live provider by these tests.
const syntheticKey = 'BSA_TEST_ONLY_SAPIFORTIS_NOT_A_LIVE_KEY_2026';
const brave = 'https://api.search.brave.com/res/v1/web/search';
const wiki = JSON.stringify({ query: { pages: [{ pageid: 180, title: 'Controlled fallback source', index: 1, extract: 'Fixture evidence.' }] } });
const defaults = { ...defaultResearchPreferences, mode: 'manual', provider: 'brave', maxRequests: 2 } as const;

function request(overrides: Partial<GatewayInput> = {}): GatewayInput {
  return { input: { explicit: true, depth: 'quick' }, preferences: defaults, query: 'orbital mechanics', privateWindow: false,
    language: 'en-US', signal: AbortSignal.timeout(5_000), current: () => true, braveKey: syntheticKey, ...overrides };
}

test('Brave is explicit, fixed-host and metadata-only, with the key only on its request', async () => {
  const destinations: string[] = [];
  const gate = new ResearchGateway(async (target, format, _signal, authorize, credential) => {
    authorize();
    destinations.push(target.origin + target.pathname);
    assert.equal(format, 'json');
    assert.equal(target.searchParams.get('q'), 'orbital mechanics');
    assert(!target.href.includes(syntheticKey));
    assert(credential === syntheticKey);
    return JSON.stringify({ web: { results: [
      { title: 'Orbit guide', url: 'https://science.example.org/orbit', description: '<strong>Visible excerpt</strong><script>never show</script>' },
      { title: 'Duplicate', url: 'https://science.example.org/orbit#overview', description: 'Duplicate canonical URL' },
      { title: 'Unsafe destination', url: 'http://example.org/unsafe', description: 'Plain text' },
    ] } });
  });
  const report = await gate.run(request());
  assert.deepEqual(destinations, [brave]);
  assert.equal(report.requestCount, 1);
  assert.deepEqual(report.sources.map(({ provider, status, title, excerpt }) => ({ provider, status, title, excerpt })), [
    { provider: 'brave', status: 'metadata', title: 'Orbit guide', excerpt: 'Visible excerpt' },
  ]);
  assert(!JSON.stringify(report).includes(syntheticKey));
  assert(!researchPrompt(report).includes(syntheticKey));
});

test('Offline, private, declined permission and unselected Manual Web never call Brave', async () => {
  let calls = 0;
  const gate = new ResearchGateway(async () => { calls++; return '{}'; });
  for (const override of [
    { preferences: { ...defaults, mode: 'offline' } },
    { preferences: { ...defaults, mode: 'permission' }, approve: async () => false },
    { privateWindow: true },
    { input: { explicit: false, depth: 'quick' } },
    { current: () => false },
  ] satisfies Partial<GatewayInput>[]) {
    assert.equal((await gate.run(request(override))).requestCount, 0);
  }
  assert.equal(calls, 0);
});

test('An active key in a query or encoded approved URL is denied before permission and transport', async () => {
  let approvals = 0;
  let calls = 0;
  const gate = new ResearchGateway(async () => { calls++; return '{}'; });
  const approve = async () => { approvals++; return true; };
  const encoded = Array.from(syntheticKey, character => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`).join('');
  for (const job of [
    request({ query: `Reject this pasted fixture key: ${syntheticKey}`, preferences: { ...defaults, mode: 'permission' }, approve }),
    request({ selectedUrl: `https://docs.example.org/result?search=${encoded}`, preferences: { ...defaults, mode: 'permission' }, approve }),
  ]) {
    const report = await gate.run(job);
    assert.equal(report.requestCount, 0);
    assert.match(report.issues.join(' '), /Remove the Brave Search API key/u);
    assert(!JSON.stringify(report).includes(syntheticKey));
  }
  assert.equal(approvals, 0);
  assert.equal(calls, 0);
});

test('Clear, fallback, approved URL and stale authorization keep the Brave credential scoped', async () => {
  const observations: { exactBrave: boolean; carryingFixtureKey: boolean }[] = [];
  let active = true;
  let revokeDuringRead = false;
  const gate = new ResearchGateway(async (target, format, _signal, _authorize, credential) => {
    const exactBrave = target.origin + target.pathname === brave && format === 'json';
    observations.push({ exactBrave, carryingFixtureKey: credential === syntheticKey });
    if (revokeDuringRead) { active = false; return JSON.stringify({ web: { results: [] } }); }
    if (exactBrave) throw new Error('The provider returned HTTP 401');
    if (format === 'article') return '<html><body><article><h1>Approved target</h1><p>Controlled fixture source.</p></article></body></html>';
    return wiki;
  });
  const fallback = await gate.run(request());
  assert.equal(fallback.sources[0]?.provider, 'wikipedia');
  assert.deepEqual(observations, [{ exactBrave: true, carryingFixtureKey: true }, { exactBrave: false, carryingFixtureKey: false }]);
  observations.length = 0;
  await gate.run(request({ braveKey: undefined }));
  await gate.run(request({ selectedUrl: brave }));
  assert(observations.every(entry => !entry.carryingFixtureKey && !entry.exactBrave));
  revokeDuringRead = true;
  const stale = await gate.run(request({ current: () => active }));
  assert.deepEqual(stale.sources, []);
  assert.match(stale.issues.join(' '), /authorization expired/i);
});

test('Brave header cannot be attached to other request formats or destinations', () => {
  const search = new URL(brave + '?q=orbital+mechanics&count=1');
  const valid = new Headers(researchHeaders('json', search, syntheticKey));
  assert(valid.get('X-Subscription-Token') === syntheticKey);
  for (const [format, destination] of [
    ['json', 'https://api.search.brave.com.example.org/res/v1/web/search'],
    ['json', 'https://api.search.brave.com/res/v1/news/search'],
    ['json', 'https://example.org/res/v1/web/search'],
    ['article', search.href],
  ] as const) {
    const headers = (() => {
      try { return new Headers(researchHeaders(format, new URL(destination), syntheticKey)); }
      catch { return undefined; }
    })();
    assert(!headers?.has('X-Subscription-Token'));
  }
  assert(!new Headers(researchHeaders('json', search)).has('X-Subscription-Token'));
  assert.throws(() => verifyResearchResponse('json', 302, { location: 'https://example.org/redirect' }), /redirect/i);
  assert.throws(() => verifyResearchResponse('json', 401, {}, true, true), /^Error: Brave Search rejected the API key or its access$/u);
  assert.throws(() => verifyResearchResponse('json', 429, {}, true, true), /^Error: Brave Search reached a request rate limit or quota$/u);
});

test('An echoed fixture credential never appears in the report, source links or model evidence', async () => {
  const gate = new ResearchGateway(async () => JSON.stringify({ web: { results: [
    { title: `Orbit guide ${syntheticKey}`, description: `Fixture excerpt ${syntheticKey}`, url: 'https://science.example.org/orbit' },
    { title: 'Credential in link', description: 'Fixture excerpt', url: `https://science.example.org/results?key=${syntheticKey}` },
  ] } }));
  const report = await gate.run(request());
  assert(!JSON.stringify(report).includes(syntheticKey));
  assert(!researchPrompt(report).includes(syntheticKey));
});

test('Chromium request hooks retain the token only for the approved Brave GET and discard other credentials', async () => {
  const mock = `
    import { EventEmitter } from 'node:events';
    let beforeRequest, beforeHeaders, proxy;
    export const captured = [];
    export const session = { fromPartition: () => ({
      setPermissionCheckHandler() {}, setPermissionRequestHandler() {}, on() {}, closeAllConnections: async () => {},
      setProxy: async config => { proxy = config.proxyRules; }, resolveProxy: async () => 'PROXY ' + new URL(proxy).host,
      webRequest: { onBeforeRequest(fn) { beforeRequest = fn; }, onBeforeSendHeaders(fn) { beforeHeaders = fn; } },
    }) };
    export const net = { request: options => {
      const request = new EventEmitter();
      request.abort = () => {};
      request.end = () => {
        const base = { url: options.url, method: options.method };
        beforeRequest(base, admission => {
          if (admission.cancel) throw new Error('Expected the scoped request to be admitted');
          const requestHeaders = { ...options.headers, Authorization: 'fixture', Cookie: 'fixture', Referer: 'fixture', Origin: 'fixture' };
          if (!options.url.startsWith('https://api.search.brave.com/')) requestHeaders['x-subscription-token'] = 'leaked-fixture';
          beforeHeaders({ ...base, requestHeaders }, result => captured.push({ ...base, headers: result.requestHeaders,
            credentials: options.credentials, redirect: options.redirect }));
          request.emit('redirect');
        });
      };
      return request;
    } };
  `;
  const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `
      export { createChromiumResearchTransport } from './src/main/research/chromium-transport';
      export { captured } from 'electron';` }, bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'controlled-browser-transport', setup(tool) {
      tool.onResolve({ filter: /^(electron|node:dns\/promises)$/ }, args => ({ path: args.path, namespace: 'controlled' }));
      tool.onLoad({ filter: /.*/, namespace: 'controlled' }, args => ({ contents: args.path === 'electron' ? mock :
        `export const lookup = async () => [{ address: '1.1.1.1' }];` }));
    } }],
  });
  const compiled = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);
  const transport = compiled.createChromiumResearchTransport();
  const signal = AbortSignal.timeout(5_000);
  const authorize = () => undefined;
  const target = new URL(brave + '?q=orbital+mechanics&count=1');
  const generic = new URL('https://search.example.org/search?q=fixture');
  await assert.rejects(transport(target, 'json', signal, authorize, syntheticKey), /redirected/u);
  await assert.rejects(transport(generic, 'json', signal, authorize, syntheticKey), /Unsafe Brave Search request/u);
  await assert.rejects(transport(generic, 'json', signal, authorize), /redirected/u);
  assert.equal(compiled.captured.length, 2);
  assert(new Headers(compiled.captured[0].headers).get('x-subscription-token') === syntheticKey);
  assert(!new Headers(compiled.captured[1].headers).has('x-subscription-token'));
  for (const sent of compiled.captured) {
    assert(!sent.url.includes(syntheticKey));
    assert.equal(sent.credentials, 'omit');
    assert.equal(sent.redirect, 'manual');
    const headers = new Headers(sent.headers);
    for (const name of ['authorization', 'cookie', 'referer', 'origin']) assert(!headers.has(name));
  }
});
