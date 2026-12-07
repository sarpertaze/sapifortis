// Explicit, bounded smoke only. Sends the fixed public topic to the named provider.
import { ResearchGateway } from '../src/main/research/gateway.ts';
import { defaultResearchPreferences } from '../src/shared/research.ts';

const provider = process.argv[2] ?? 'wikipedia';
if (!['wikipedia', 'europe-pmc', 'crossref', 'pubmed'].includes(provider)) throw new Error('Select a built-in public provider');
const report = await new ResearchGateway().run({
  input: { explicit: true, depth: 'quick' }, preferences: { ...defaultResearchPreferences, mode: 'manual', provider, maxRequests: 2, maxSources: 1 },
  query: 'Kepler space telescope', language: 'en-US', privateWindow: false, signal: AbortSignal.timeout(20_000), current: () => true,
});
console.log(JSON.stringify({ provider, mode: report.mode, requestCount: report.requestCount, issues: report.issues, sources: report.sources.map(({ excerpt, ...source }) => source) }, null, 2));
if (!report.sources.some((source) => source.provider === provider && source.status !== 'unavailable')) process.exitCode = 1;
