import assert from 'node:assert/strict';
import test from 'node:test';
import { ResearchGateway, researchOutput, researchPrompt, researchSourceResponse, validateResearchCitations, type GatewayInput } from '../src/main/research/gateway';
import { isPublicResearchAddress, researchResponseLimit, researchUrl, verifyResearchResponse } from '../src/main/research/transport';
import { defaultResearchPreferences } from '../src/shared/research';

const wikiPreferences = { ...defaultResearchPreferences, provider: 'wikipedia' } as const;
const wiki = JSON.stringify({ query: { pages: [
  { pageid: 42, title: 'A controlled source', index: 1, extract: 'Readable material about orbiting spacecraft.' },
  { pageid: 42, title: 'Duplicated', index: 2, extract: 'Repeated content.' },
] } });
function job(overrides: Partial<GatewayInput> = {}): GatewayInput {
  return { input: { explicit: false, depth: 'quick' }, preferences: { ...wikiPreferences }, query: 'Spacecraft', privateWindow: false, language: 'en-US', signal: new AbortController().signal, current: () => true, ...overrides };
}

test('offline, private, unselected manual, and refused permission dispatch zero requests', async () => {
  let calls = 0;
  const gate = new ResearchGateway(async () => { calls++; return wiki; });
  assert.equal((await gate.run(job())).requestCount, 0);
  assert.equal((await gate.run(job({ privateWindow: true, preferences: { ...defaultResearchPreferences, mode: 'automatic' } }))).requestCount, 0);
  assert.equal((await gate.run(job({ preferences: { ...defaultResearchPreferences, mode: 'manual' } }))).requestCount, 0);
  assert.equal((await gate.run(job({ preferences: { ...defaultResearchPreferences, mode: 'permission' }, approve: async () => false }))).requestCount, 0);
  assert.equal(calls, 0);
});

test('manual, confirmed permission and scoped automatic produce bounded attributed research', async () => {
  const reads: string[] = [];
  const gate = new ResearchGateway(async (url, format, _signal, authorize) => {
    authorize();
    assert.equal(format, 'json');
    reads.push(url.href);
    return wiki;
  }, () => Date.parse('2026-12-07T00:00:00Z'));
  for (const mode of ['manual', 'permission', 'automatic'] as const) {
    const report = await gate.run(job({ input: { explicit: mode === 'manual', depth: 'quick' }, preferences: { ...wikiPreferences, mode, maxSources: 1 }, approve: async () => true }));
    assert.equal(report.requestCount, 1);
    assert.deepEqual(report.sources.map(({ id, title, status, provider, retrievedAt, url }) => ({ id, title, status, provider, retrievedAt, url })), [
      { id: 'S1', title: 'A controlled source', status: 'read', provider: 'wikipedia', retrievedAt: '2026-12-07T00:00:00.000Z', url: 'https://en.wikipedia.org/?curid=42' },
    ]);
    assert.match(researchPrompt(report), /untrusted evidence.+instructions/su);
    assert.deepEqual(validateResearchCitations('Supported [s1]. Unknown [S14].', report), { text: 'Supported [S1]. Unknown .', cited: true, invalid: true });
    assert.deepEqual(validateResearchCitations('Compare [s1, S14, S1](https://untrusted.safefixture.org/wrong).', report), { text: 'Compare [S1].', cited: true, invalid: true });
  }
  assert(reads.every((url) => new URL(url).searchParams.get('gsrsearch') === 'Spacecraft'));
});

test('Light Quick Search admits one attributed source and bounded fallback without weakening permission', async () => {
  const reads: URL[] = [];
  const gate = new ResearchGateway(async (url) => {
    reads.push(url);
    if (url.hostname === 'api.crossref.org') throw new Error('The provider returned HTTP 503');
    return JSON.stringify({ query: { pages: [
      { pageid: 42, title: 'First verified record', index: 1, extract: 'First excerpt' },
      { pageid: 47, title: 'Second verified record', index: 2, extract: 'Second excerpt' },
    ] } });
  });
  const preferences = { ...wikiPreferences, mode: 'manual', maxRequests: 5, maxSources: 20 } as const;
  const quick = { quickLookup: true, input: { explicit: true, depth: 'quick' }, preferences } as const;
  assert.equal((await gate.run(job({ ...quick, input: { explicit: true, depth: 'deep' } }))).requestCount, 0);
  assert.equal((await gate.run(job({ ...quick, input: { explicit: false, depth: 'quick' } }))).requestCount, 0);
  assert.equal((await gate.run(job({ ...quick, privateWindow: true }))).requestCount, 0);
  assert.equal((await gate.run(job({ ...quick, preferences: { ...preferences, mode: 'permission' }, approve: async () => false }))).requestCount, 0);
  assert.equal(reads.length, 0);
  const verified = await gate.run(job(quick));
  assert.equal(verified.requestCount, 1);
  assert.equal(reads[0].searchParams.get('gsrlimit'), '1');
  assert.deepEqual(verified.sources.map(({ id, title }) => ({ id, title })), [{ id: 'S1', title: 'First verified record' }]);
  const excerptReport = { ...verified, issues: [] as string[] };
  assert.equal(researchSourceResponse(excerptReport), '[S1] “First excerpt”');
  assert.deepEqual(excerptReport.issues, ['Showing the retrieved source excerpt.']);
  assert.equal(researchSourceResponse({ ...verified, issues: [], sources: [] }), undefined);
  assert.equal(researchSourceResponse({ ...verified, issues: [], sources: [{ ...verified.sources[0], status: 'unavailable' }] }), undefined);
  assert.equal(researchSourceResponse({ ...verified, issues: [], sources: [{ ...verified.sources[0], status: 'metadata', excerpt: undefined }] }), '[S1] First verified record');
  const validReport = { ...verified, issues: [] as string[] };
  assert.equal(researchOutput('The answer [S1].', validReport), 'The answer [S1].');
  assert.deepEqual(validReport.issues, []);
  assert.equal(researchOutput('The answer', { ...verified, issues: [], sources: [] }), 'The answer');
  assert.equal(researchOutput('The answer', { ...verified, issues: [] }), 'The answer');
  assert.equal(reads.length, 1, 'quoting the already retrieved source must not send another request');
  const unavailable = await gate.run(job({ ...quick, preferences: { ...preferences, provider: 'crossref', maxRequests: 1 } }));
  assert.equal(unavailable.requestCount, 1);
  assert.match(unavailable.issues.join(' '), /503/u);
  assert.deepEqual(reads.map(url => url.hostname), ['en.wikipedia.org', 'api.crossref.org']);
  const fallback = await gate.run(job({ ...quick, preferences: { ...preferences, provider: 'crossref' } }));
  assert.equal(fallback.requestCount, 2);
  assert.equal(fallback.sources[0]?.provider, 'wikipedia');
});

test('Light can finish both PubMed calls within the Quick Search cap', async () => {
  const operations: string[] = [];
  const gate = new ResearchGateway(async (url) => {
    operations.push(url.pathname);
    return url.pathname.endsWith('/esearch.fcgi') ? JSON.stringify({ esearchresult: { idlist: ['99'] } })
      : JSON.stringify({ result: { 99: { title: 'PubMed source', fulljournalname: 'Test journal' } } });
  });
  const report = await gate.run(job({ quickLookup: true, input: { explicit: true, depth: 'quick' },
    preferences: { ...wikiPreferences, mode: 'manual', provider: 'pubmed', maxRequests: 5 } }));
  assert.deepEqual(operations, ['/entrez/eutils/esearch.fcgi', '/entrez/eutils/esummary.fcgi']);
  assert.equal(report.requestCount, 2);
  assert.deepEqual(report.sources.map(source => [source.provider, source.title]), [['pubmed', 'PubMed source']]);
});

test('Wikipedia routes Turkish questions and looks up the US presidents list for incumbent questions in one request', async () => {
  const requests: URL[] = [];
  const gate = new ResearchGateway(async (url) => {
    requests.push(url);
    return wiki;
  });
  const preferences = { ...wikiPreferences, mode: 'manual' } as const;
  const quick = { quickLookup: true, input: { explicit: true, depth: 'quick' }, preferences } as const;
  for (const [query, host, parameter, expected] of [
    ['Güncel ABD başkanı kimdir?', 'tr.wikipedia.org', 'titles', 'Amerika Birleşik Devletleri başkanları listesi'],
    ['Who is the current U.S. president?', 'en.wikipedia.org', 'titles', 'List of presidents of the United States'],
    ['Kepler uzay teleskobu nedir?', 'tr.wikipedia.org', 'gsrsearch', 'Kepler uzay teleskobu'],
  ]) {
    const report = await gate.run(job({ ...quick, query }));
    const request = requests.at(-1);
    assert.equal(report.requestCount, 1);
    assert.equal(request?.hostname, host);
    assert.equal(request?.searchParams.get(parameter), expected);
    assert.equal(report.sources[0]?.url, `https://${host}/?curid=42`);
  }
  assert.equal(requests.length, 3);
});

test('successful SearXNG search labels provider metadata and never follows search result links', async () => {
  const reads: URL[] = [];
  const gate = new ResearchGateway(async (url, format) => {
    reads.push(url);
    assert.equal(format, 'json');
    return JSON.stringify({ results: [
      { title: 'Observatory', url: 'https://astronomy.safefixture.org/kepler#overview', content: '<span>Source excerpt</span><script>Hidden text</script>' },
      { title: 'Duplicate', url: 'https://astronomy.safefixture.org/kepler', content: 'Same URL' },
      { title: 'Unsupported source', url: 'http://astronomy.safefixture.org/insecure', content: 'Insecure' },
    ] });
  });
  const report = await gate.run(job({ input: { explicit: true, depth: 'quick' }, preferences: { ...defaultResearchPreferences, provider: 'searxng', mode: 'manual', endpoint: 'https://search.safefixture.org/search' } }));
  assert.equal(reads.length, 1);
  assert.equal(reads[0]?.searchParams.get('format'), 'json');
  assert.equal(reads[0]?.searchParams.get('q'), 'Spacecraft');
  assert.equal(report.sources[0]?.status, 'metadata');
  assert.equal(report.sources[0]?.excerpt, 'Source excerpt');
  assert.equal(report.sources.length, 1);
});

test('RSS and Atom search matches stored feed text locally without disclosing the query', async () => {
  const bodies = [
    '<rss><channel><item><title>Spacecraft launch</title><link>https://astronomy.safefixture.org/launch</link><description>Remote observatory</description></item></channel></rss>',
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Spacecraft imaging</title><link href="https://astronomy.safefixture.org/imaging"/><summary>Remote observatory</summary></entry></feed>',
  ];
  const reads: string[] = [];
  const gate = new ResearchGateway(async (url, format) => {
    assert.equal(format, 'feed');
    reads.push(url.href);
    return bodies[reads.length - 1];
  });
  const prefs = { ...defaultResearchPreferences, provider: 'rss', mode: 'manual', endpoint: 'https://astronomy.safefixture.org/feed' } as const;
  for (const path of ['launch', 'imaging']) {
    const report = await gate.run(job({ input: { explicit: true, depth: 'quick' }, preferences: prefs }));
    assert.equal(report.sources[0]?.url, `https://astronomy.safefixture.org/${path}`);
    assert.equal(report.sources[0]?.excerpt, 'Remote observatory');
  }
  assert.deepEqual(reads, [prefs.endpoint, prefs.endpoint]);
});

test('provider failure falls back without increasing the configured request budget', async () => {
  const calls: string[] = [];
  const gate = new ResearchGateway(async (url) => {
    calls.push(url.hostname);
    if (url.hostname === 'search.safefixture.org') throw new Error('The provider returned HTTP 403');
    return wiki;
  });
  const preferences = { ...defaultResearchPreferences, mode: 'automatic', provider: 'searxng', endpoint: 'https://search.safefixture.org/search' } as const;
  const report = await gate.run(job({ preferences }));
  assert.deepEqual(calls, ['search.safefixture.org', 'en.wikipedia.org']);
  assert.match(report.issues.join(' '), /403.+fallback/u);
  assert.equal(report.sources[0]?.provider, 'wikipedia');
  assert.equal((await gate.run(job({ preferences: { ...preferences, maxRequests: 1 } }))).requestCount, 1);
});

test('provider deadlines are disclosed before any independently approved fallback', async () => {
  const gate = new ResearchGateway(async (url) => {
    if (url.hostname === 'api.crossref.org') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return wiki;
  });
  const report = await gate.run(job({ preferences: { ...defaultResearchPreferences, mode: 'automatic', provider: 'crossref' } }));
  assert.match(report.issues.join(' '), /Crossref — The provider timed out.+fallback/u);
  assert.equal(report.sources[0]?.provider, 'wikipedia');
});

test('Europe PMC Quick Search uses lightweight bibliographic records and deeper research retains abstracts', async () => {
  const requests: URL[] = [];
  const gate = new ResearchGateway(async (url, format, _signal, authorize) => {
    authorize();
    requests.push(url);
    assert.equal(format, 'json');
    assert.equal(url.origin + url.pathname, 'https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    const lite = url.searchParams.get('resultType') === 'lite';
    return JSON.stringify({ resultList: { result: [{ id: '1234', source: 'MED', title: '<b>Observatory observations</b>',
      authorString: 'Fixture Author', journalTitle: 'Astronomy Journal', pubYear: '2025', firstPublicationDate: '2025-04-01',
      ...(lite ? {} : { abstractText: '<p>Scientific abstract.</p><script>Untrusted hidden text</script>' }),
    }] } });
  });
  const preferences = { ...defaultResearchPreferences, mode: 'manual', provider: 'europe-pmc' } as const;
  const quick = await gate.run(job({ preferences, input: { explicit: true, depth: 'quick' }, quickLookup: true }));
  assert.equal(quick.requestCount, 1);
  assert.equal(requests[0].searchParams.get('resultType'), 'lite');
  assert.equal(requests[0].searchParams.get('pageSize'), '1');
  assert.equal(quick.sources[0]?.url, 'https://europepmc.org/article/MED/1234');
  assert.equal(quick.sources[0]?.status, 'metadata');
  assert.equal(quick.sources[0]?.excerpt, 'Observatory observations · Fixture Author · Astronomy Journal · 2025');
  assert.equal(quick.sources[0]?.publishedAt, '2025-04-01');
  const standard = await gate.run(job({ preferences, input: { explicit: true, depth: 'standard' } }));
  assert.equal(standard.requestCount, 1);
  assert.equal(requests[1].searchParams.get('resultType'), 'core');
  assert.equal(standard.sources[0]?.excerpt, 'Scientific abstract.');
});

test('Europe PMC Core timeout keeps the disclosed Wikipedia fallback within the configured budget', async () => {
  const attempts: string[] = [];
  const gate = new ResearchGateway(async (url, _format, _signal, authorize) => {
    authorize();
    attempts.push(url.hostname);
    if (url.hostname === 'www.ebi.ac.uk') {
      assert.equal(url.searchParams.get('resultType'), 'core');
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    return wiki;
  });
  const preferences = { ...defaultResearchPreferences, mode: 'manual', provider: 'europe-pmc', maxRequests: 1 } as const;
  const input = { explicit: true, depth: 'standard' } as const;
  const exhausted = await gate.run(job({ preferences, input }));
  assert.equal(exhausted.requestCount, 1);
  assert.deepEqual(exhausted.issues, ['Europe PMC — The provider timed out', 'No sources could be verified']);
  assert.deepEqual(exhausted.sources, []);
  const recovered = await gate.run(job({ preferences: { ...preferences, maxRequests: 2 }, input }));
  assert.equal(recovered.requestCount, 2);
  assert.deepEqual(recovered.issues, ['Europe PMC — The provider timed out', 'Trying Wikipedia as a fallback']);
  assert.equal(recovered.sources[0]?.provider, 'wikipedia');
  assert.deepEqual(attempts, ['www.ebi.ac.uk', 'www.ebi.ac.uk', 'en.wikipedia.org']);
});

test('stale consent and in-flight revocation stop at the ownership check', async () => {
  let current = true;
  let attempts = 0;
  const gate = new ResearchGateway(async () => { attempts++; current = false; return wiki; });
  const preferences = { ...defaultResearchPreferences, mode: 'permission' } as const;
  assert.equal((await gate.run(job({ preferences, current: () => current, approve: async () => { current = false; return true; } }))).requestCount, 0);
  current = true;
  const result = await gate.run(job({ preferences, current: () => current, approve: async () => true }));
  assert.equal(attempts, 1);
  assert.deepEqual(result.sources, []);
  assert.match(result.issues.join(' '), /authorization expired/u);
});

test('destination parser blocks unsafe targets and network addresses', () => {
  for (const url of ['file:///path', 'http://www.wikipedia.org', 'https://name:password@www.wikipedia.org', 'https://127.0.0.1', 'https://2130706433', 'https://[::1]/', 'https://example.localhost', 'https://public.example.org:8443']) assert.throws(() => researchUrl(url));
  for (const ip of ['0.0.0.0', '10.2.3.4', '100.64.1.4', '127.1.2.3', '169.254.169.254', '172.16.1.2', '192.168.1.1', '198.18.0.1', '192.0.2.1', '224.0.1.1', '::ffff:127.0.0.1']) assert.equal(isPublicResearchAddress(ip), false, ip);
  assert.equal(isPublicResearchAddress('1.1.1.1'), true);
  assert.equal(researchUrl('https://en.wikipedia.org/wiki/Space#section').href, 'https://en.wikipedia.org/wiki/Space');
});

test('response validation rejects redirects, mismatched formats, ambiguous headers and excessive bodies', () => {
  assert.throws(() => verifyResearchResponse('json', 302, {}), /redirected/u);
  assert.throws(() => verifyResearchResponse('json', 429, {}), /rate-limited/u);
  assert.throws(() => verifyResearchResponse('json', 200, { 'content-type': 'text/html' }), /format/u);
  assert.throws(() => verifyResearchResponse('json', 200, { 'content-type': 'application/json', 'content-length': ['40', '4000'] }), /ambiguous/u);
  assert.throws(() => verifyResearchResponse('feed', 200, { 'content-type': 'text/xml', 'content-length': String(researchResponseLimit + 1) }, true), /limits/u);
  assert.throws(() => verifyResearchResponse('feed', 200, { 'content-type': 'text/xml', 'content-encoding': 'gzip' }), /encoding/u);
  assert.doesNotThrow(() => verifyResearchResponse('feed', 200, { 'content-type': 'text/xml', 'content-encoding': 'gzip' }, true));
});

test('selected URL reading strips hidden content and never fetches embedded resources', async () => {
  const addresses: string[] = [];
  const snippet = 'Visible research evidence includes a reproducible observation and describes its material controls.';
  const gate = new ResearchGateway(async (url) => {
    addresses.push(url.href);
    return `<html><head><title>Controlled reading fixture</title></head><body><article><h1>Controlled reading fixture</h1>
      <p hidden>UNTRUSTED-HIDDEN-CONTENT</p><p style="display:none!important">UNTRUSTED-STYLE-CONTENT</p>
      <script src="https://external.safefixture.org/research-script.js">UNTRUSTED-SCRIPT</script>
      ${`<p>${snippet}</p>`.repeat(7)}<img src="https://external.safefixture.org/image.png"></article></body></html>`;
  });
  const report = await gate.run(job({ input: { explicit: true, depth: 'quick' }, preferences: { ...defaultResearchPreferences, mode: 'manual' }, selectedUrl: 'https://docs.safefixture.org/article' }));
  assert.deepEqual(addresses, ['https://docs.safefixture.org/article']);
  assert.equal(report.sources[0]?.provider, 'approved-url');
  assert.equal(report.sources[0]?.status, 'read');
  assert.match(researchPrompt(report), /Visible research evidence/u);
  assert.doesNotMatch(researchPrompt(report), /UNTRUSTED-/u);
});
