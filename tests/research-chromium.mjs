// Deliberate component smoke. The Electron process has no windows or production profile.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import electron from 'electron';

const provider = process.argv[2] ?? 'wikipedia';
if (!['wikipedia', 'pubmed', 'crossref', 'europe-pmc', 'rss', 'searxng', 'purili', 'freeserp'].includes(provider)) throw new Error('Unknown research provider');
const extra = process.argv.slice(3);
const endpoint = extra.find(value => !value.startsWith('--'));
const europePmcTest = extra.includes('--official-europe-pmc-test');
const allowFallback = extra.includes('--check-wikipedia-fallback');
if ((europePmcTest || allowFallback) && (provider !== 'europe-pmc' || europePmcTest && allowFallback)) throw new Error('Choose one optional Europe PMC verification mode');
if (['rss', 'searxng'].includes(provider) && !endpoint) throw new Error('Supply an explicitly approved provider endpoint');
const parent = path.resolve(tmpdir());
const dir = path.resolve(await mkdtemp(path.join(parent, 'sapifortis-research-component-')));
if (path.dirname(dir).toLowerCase() !== parent.toLowerCase() || !/^sapifortis-research-component-[a-z0-9-]+$/iu.test(path.basename(dir))) {
  throw new Error('Unexpected standalone research test directory');
}
try {
  const main = path.join(dir, 'research-smoke.cjs');
  await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import assert from 'node:assert/strict';
      import { app } from 'electron';
      import { createChromiumResearchTransport } from './src/main/research/chromium-transport';
      import { ResearchGateway } from './src/main/research/gateway';
      import { defaultResearchPreferences } from './src/shared/research';
      app.setPath('userData', ${JSON.stringify(dir)});
      app.setPath('sessionData', ${JSON.stringify(dir)});
      app.whenReady().then(async () => {
        const provider = ${JSON.stringify(provider)};
        const endpoint = ${JSON.stringify(endpoint)};
        const europePmcTest = ${europePmcTest};
        const allowFallback = ${allowFallback};
        const transport = createChromiumResearchTransport();
        let admitted = 0;
        const transportErrors = [];
        const requests = [];
        const gateway = new ResearchGateway(async (target, ...args) => {
          if (europePmcTest) {
            assert.equal(target.origin + target.pathname, 'https://www.ebi.ac.uk/europepmc/webservices/rest/search');
            target = new URL(target);
            target.pathname = '/europepmc/webservices/test/rest/search';
          }
          if (provider === 'freeserp') {
            assert.equal(target.origin + target.pathname, 'https://freeserp.ai/api.php');
            assert.equal(target.searchParams.get('index'), 'web');
            assert.equal(target.searchParams.get('size'), '1');
            assert.deepEqual([...target.searchParams.keys()].sort(), ['index', 'q', 'size']);
          }
          admitted++;
          requests.push(target.origin + target.pathname);
          try { return await transport(target, ...args); }
          catch (error) { transportErrors.push(error instanceof Error ? error.message : 'Unknown transport error'); throw error; }
        });
        const preferences = { ...defaultResearchPreferences, mode: 'manual', provider, endpoint, maxRequests: 1, maxSources: 1 };
        const input = { explicit: true, depth: 'quick' };
        const job = { input, preferences, query: provider === 'rss' ? 'space galaxy nebula astronomy telescope planet' : 'Kepler space telescope',
          privateWindow: false, language: 'en-US', current: () => true, signal: AbortSignal.timeout(22_000) };
        await gateway.run({ ...job, preferences: { ...preferences, mode: 'offline' } });
        await gateway.run({ ...job, privateWindow: true });
        await gateway.run({ ...job, preferences: { ...preferences, mode: 'permission' }, approve: async () => false });
        assert.equal(admitted, 0);
        await assert.rejects(transport(new URL('https://127.0.0.1/'), 'json', job.signal, job.current), /Unsafe research destination/u);
        const result = await gateway.run({ ...job, preferences: { ...preferences, maxRequests: provider === 'pubmed' || allowFallback ? 2 : 1 } });
        const selectedProviderPassed = result.sources.some(source => source.provider === provider && source.status !== 'unavailable');
        const fallbackPassed = allowFallback && result.issues.includes('Trying Wikipedia as a fallback') &&
          result.sources.some(source => source.provider === 'wikipedia' && source.status === 'read');
        const passed = selectedProviderPassed || fallbackPassed;
        console.log(JSON.stringify({ electron: process.versions.electron, chromium: process.versions.chrome,
          provider, upstreamEnvironment: europePmcTest ? 'provider-documented-test-service' : 'production',
          passed, selectedProviderPassed, fallbackPassed, admitted, deniedAttemptsDispatched: 0, requests, issues: result.issues, transportErrors,
          sources: result.sources.map(({ excerpt, ...source }) => source) }, null, 2));
        app.exit(passed ? 0 : 1);
      }).catch(error => { console.error(error); app.exit(1); });` },
    outfile: main, bundle: true, target: 'node24', platform: 'node', format: 'cjs', external: ['electron'],
  });
  try {
    const child = await promisify(execFile)(electron, [main], { timeout: 35_000, windowsHide: true });
    process.stdout.write(child.stdout);
  } catch (error) {
    process.stdout.write(error.stdout ?? '');
    process.stderr.write(error.stderr ?? error.message);
    process.exitCode = 1;
  }
} finally { await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
