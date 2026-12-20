import { dialogText } from '../platform/dialog-copy';
import { appDialogs } from '../platform/app-dialog';
import { createHash, randomUUID } from 'node:crypto';
import type { BrowserDataStore } from './data-store.js';
import type { ServiceContext } from './downloads.js';
import { fetchPublicJson, publicHttpsUrl } from './transport.js';

const PROVIDERS = ['wikipedia', 'pubmed', 'europe-pmc', 'crossref', 'searxng', 'brave'] as const;
type Provider = typeof PROVIDERS[number];
const MODES = ['offline', 'manual', 'permission', 'automatic'] as const;
type Mode = typeof MODES[number];
type Settings = { mode: Mode; provider: Provider; searxng?: string };
const DEFAULTS: Settings = { mode: 'offline', provider: 'wikipedia' };
const QUOTAS = { quick: { requests: 2, sources: 3 }, standard: { requests: 5, sources: 5 },
  extended: { requests: 5, sources: 8 }, deep: { requests: 5, sources: 12 } };
type Level = keyof typeof QUOTAS;
type RecordData = Record<string, unknown>;
type Source = { url: string; title: string; publisher: string; status: 'read' | 'metadata'; excerpt?: string };
type Allowance = { scope: string; owner: string; request: string; expires: number };

function record(value: unknown): RecordData {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function plain(value: unknown, limit: number) {
  return typeof value === 'string' ? value.replace(/<[^<>]*>/gu, '').replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
}

function searchUrl(base: string, parameters: Record<string, string>) {
  const url = new URL(base);
  url.search = new URLSearchParams(parameters).toString();
  return url;
}

function ownerId(owner: ServiceContext) {
  return `${owner.profileId}:${owner.window.id}:${owner.activeContents?.id ?? 0}`;
}

export class ResearchService {
  private readonly requests = new Map<string, AbortController>();
  private readonly approvals = new Map<string, Allowance>();
  private readonly rate = new Map<string, number[]>();

  constructor(private readonly data: BrowserDataStore,
    private readonly fetchJson: typeof fetchPublicJson = fetchPublicJson) {}

  private settings(profile: string) {
    return { ...DEFAULTS, ...this.data.setting<Settings>(profile, 'research.settings') };
  }

  async handle(owner: ServiceContext, action: string, input: RecordData) {
    const settings = owner.privateMode ? DEFAULTS : this.settings(owner.profileId);
    const key = ownerId(owner);
    if (action === 'stop') {
      this.requests.get(key)?.abort();
      return true;
    }
    if (action === 'settings') {
      if (owner.privateMode || !Object.keys(input).length) return settings;
      return this.update(owner, settings, input);
    }
    if (action !== 'search') throw new Error('Unsupported research action.');
    if (owner.privateMode || settings.mode === 'offline') {
      return { state: 'offline', sources: [], reason: 'Online research is disabled in this context.' };
    }
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 240 ||
        /[\u0000-\u001f\u007f]/u.test(input.query)) throw new Error('Enter a search query of up to 240 characters.');
    const provider = ((PROVIDERS as readonly unknown[]).includes(input.provider) ? input.provider : settings.provider) as Provider;
    if (provider === 'brave' || (provider === 'searxng' && !settings.searxng)) {
      return { state: 'unavailable', sources: [], reason: `${provider === 'brave' ? 'Brave Search' : 'SearXNG'} is not configured.` };
    }
    const level = typeof input.level === 'string' && Object.hasOwn(QUOTAS, input.level) ? input.level as Level : 'standard';
    const query = input.query.trim();
    if (settings.mode === 'permission') {
      const request = createHash('sha256').update(JSON.stringify([provider, query, level])).digest('hex');
      const token = typeof input.token === 'string' ? input.token : '';
      const grant = this.approvals.get(token);
      if (grant && grant.owner === key && grant.scope === owner.profileId) this.approvals.delete(token);
      if (!grant || grant.owner !== key || grant.scope !== owner.profileId || grant.request !== request ||
          grant.expires <= Date.now()) {
        for (const [id, row] of this.approvals) if (row.expires <= Date.now()) this.approvals.delete(id);
        if (this.approvals.size >= 64) this.approvals.delete(this.approvals.keys().next().value!);
        const issued = randomUUID();
        this.approvals.set(issued, { owner: key, scope: owner.profileId, request, expires: Date.now() + 120_000 });
        return { state: 'permission-required', sources: [], token: issued,
          reason: 'Confirm sending this query to the selected research provider.' };
      }
    }
    if (owner.window.isDestroyed() || ownerId(owner) !== key) return { state: 'cancelled', sources: [] };
    if (this.requests.has(key)) throw new Error('A research request is already running in this tab.');
    if (this.requests.size >= 4) throw new Error('The research request limit was reached.');
    const controller = new AbortController();
    this.requests.set(key, controller);
    const stop = () => controller.abort();
    const contents = owner.activeContents;
    owner.window.once('closed', stop);
    contents?.once('did-start-navigation', stop);
    contents?.once('destroyed', stop);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    let calls = 0;
    try {
      const quota = QUOTAS[level];
      const get = async (url: URL) => {
        signal.throwIfAborted();
        this.consume(owner.profileId);
        if (++calls > quota.requests) throw new Error('The request exceeded its source quota.');
        return this.fetchJson(url, { signal, maximum: 2 * 1024 * 1024,
          headers: { 'user-agent': 'SapifortisBrowser/1.1 (on-demand research client)' } });
      };
      const language = input.language === 'tr' || input.language === 'sv' ? input.language : 'en';
      const sources = await this.retrieve(provider, settings, query, language, quota.sources, get);
      signal.throwIfAborted();
      const seen = new Set<string>();
      const results = sources.filter((item) => {
        if (!item.title || !item.url || seen.has(item.url)) return false;
        seen.add(item.url);
        return true;
      }).slice(0, quota.sources).map((row, index) => ({
        ...row, id: `S${index + 1}`, retrievedAt: new Date().toISOString(),
      }));
      return { state: results.length ? 'completed' : 'no-evidence', sources: results, requests: calls,
        excerpt: level === 'quick' && results[0]?.excerpt ? { text: results[0].excerpt, sourceId: results[0].id } : undefined };
    } catch (error) {
      return { state: controller.signal.aborted ? 'cancelled' : 'unavailable', sources: [], requests: calls,
        reason: controller.signal.aborted ? 'The research request was cancelled.'
          : signal.aborted ? 'The research provider timed out.'
          : error instanceof Error ? error.message.replace(/https?:\/\/\S+/gu, '[provider]') : 'The research provider failed.' };
    } finally {
      this.requests.delete(key);
      owner.window.removeListener('closed', stop);
      if (contents && !contents.isDestroyed()) {
        contents.removeListener('did-start-navigation', stop);
        contents.removeListener('destroyed', stop);
      }
    }
  }

  dispose() {
    for (const request of this.requests.values()) request.abort();
    this.approvals.clear();
  }

  private consume(profile: string) {
    const now = Date.now();
    const queue = (this.rate.get(profile) ?? []).filter((entry) => now - entry < 60_000);
    if (queue.length >= 5) throw new Error('The research provider request budget has been reached for this minute.');
    this.rate.set(profile, [...queue, now]);
  }

  private async update(owner: ServiceContext, previous: Settings, input: RecordData) {
    const next = { ...previous };
    if ((PROVIDERS as readonly unknown[]).includes(input.provider)) next.provider = input.provider as Provider;
    if ((MODES as readonly unknown[]).includes(input.mode)) next.mode = input.mode as Mode;
    if (input.searxng !== undefined) {
      if (!input.searxng) next.searxng = undefined;
      else {
        const endpoint = publicHttpsUrl(input.searxng);
        if (endpoint.search || endpoint.hash || endpoint.pathname !== '/') {
          throw new Error('Enter the public HTTPS origin of the SearXNG instance.');
        }
        next.searxng = endpoint.origin;
      }
    }
    if ((next.mode === 'automatic' && previous.mode !== 'automatic') || (next.searxng && next.searxng !== previous.searxng)) {
      const result = await appDialogs.showMessageBox(owner.window, {
        type: 'warning', message: next.mode === 'automatic' ? dialogText(owner.window, 'Enable automatic online research for this profile?', 'Bu profil için otomatik çevrimiçi araştırma etkinleştirilsin mi?', 'Aktivera automatisk webbsökning för den här profilen?')
          : dialogText(owner.window, 'Use this SearXNG server for online research?', 'Çevrimiçi araştırmada bu SearXNG sunucusu kullanılsın mı?', 'Använd den här SearXNG-servern för webbsökningar?'),
        detail: next.searxng && next.searxng !== previous.searxng ? next.searxng
          : dialogText(owner.window, 'Research queries go to the chosen public provider. You can switch back to Offline at any time.', 'Sorgular seçilen sağlayıcıya gönderilir. İstediğiniz zaman çevrimdışı moda dönebilirsiniz.', 'Sökfrågorna skickas till den valda leverantören. Du kan när som helst återgå till offlineläget.'),
        buttons: ['Cancel', 'Allow'], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (result.response !== 1 || owner.window.isDestroyed()) return previous;
    }
    for (const [key, request] of this.requests) if (key.startsWith(`${owner.profileId}:`)) request.abort();
    for (const [key, grant] of this.approvals) if (grant.scope === owner.profileId) this.approvals.delete(key);
    this.data.saveSetting(owner.profileId, 'research.settings', next);
    return next;
  }

  private async retrieve(provider: Provider, settings: Settings, query: string, language: string,
    limit: number, get: (url: URL) => Promise<unknown>): Promise<Source[]> {
    if (provider === 'wikipedia') {
      const origin = `https://${language}.wikipedia.org`;
      const result = record(await get(searchUrl(`${origin}/w/api.php`, {
        action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrsearch: query,
        gsrlimit: String(limit), gsrnamespace: '0', prop: 'extracts', exintro: '1', explaintext: '1',
        exlimit: String(Math.min(limit, 10)), exchars: '600',
      })));
      if (result.error) throw new Error('Wikipedia could not process this search.');
      return array(record(result.query).pages).map(record)
        .filter((item) => Number.isSafeInteger(item.pageid))
        .sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0))
        .map((item) => ({
          url: `${origin}/?curid=${Number(item.pageid)}`, title: plain(item.title, 280), publisher: 'Wikipedia',
          status: item.extract ? 'read' : 'metadata', excerpt: plain(item.extract, 600) || undefined,
        }));
    }
    if (provider === 'pubmed') {
      const origin = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
      const first = record(await get(searchUrl(`${origin}/esearch.fcgi`, {
        db: 'pubmed', retmode: 'json', retmax: String(limit), term: query,
      })));
      const ids = array(record(first.esearchresult).idlist).filter((item): item is string =>
        typeof item === 'string' && /^\d{1,12}$/u.test(item)).slice(0, limit);
      if (!ids.length) return [];
      const summary = record(record(await get(searchUrl(`${origin}/esummary.fcgi`, {
        db: 'pubmed', retmode: 'json', id: ids.join(','),
      }))).result);
      return ids.map((id) => ({ url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
        title: plain(record(summary[id]).title, 280), publisher: plain(record(summary[id]).source, 100) || 'PubMed',
        status: 'metadata' }));
    }
    if (provider === 'europe-pmc') {
      const result = record(await get(searchUrl('https://www.ebi.ac.uk/europepmc/webservices/rest/search', {
        query, format: 'json', resultType: 'core', pageSize: String(limit),
      })));
      return array(record(result.resultList).result).map(record)
        .filter((row) => typeof row.source === 'string' && /^[A-Z]{2,8}$/u.test(row.source) &&
          typeof row.id === 'string' && /^[\w.-]{1,80}$/u.test(row.id))
        .map((row) => ({
          url: `https://europepmc.org/article/${row.source}/${row.id}`,
          title: plain(row.title, 280), publisher: plain(row.journalTitle, 100) || 'Europe PMC',
          status: row.abstractText ? 'read' : 'metadata', excerpt: plain(row.abstractText, 600) || undefined,
        }));
    }
    if (provider === 'crossref') {
      const result = record(await get(searchUrl('https://api.crossref.org/works', {
        query, rows: String(limit), select: 'DOI,title,publisher,abstract',
      })));
      return array(record(result.message).items).map(record)
        .filter((row) => typeof row.DOI === 'string' && /^10\.\d{4,9}\/[\w./():;+-]{1,160}$/iu.test(row.DOI))
        .map((row) => ({
          url: `https://doi.org/${encodeURI(String(row.DOI))}`,
          title: plain(array(row.title)[0], 280), publisher: plain(row.publisher, 100) || 'Crossref',
          status: row.abstract ? 'read' : 'metadata', excerpt: plain(row.abstract, 600) || undefined,
        }));
    }
    if (provider === 'searxng' && settings.searxng) {
      const result = record(await get(searchUrl(`${settings.searxng}/search`, { q: query, format: 'json' })));
      return array(result.results).slice(0, limit).map(record).flatMap((row): Source[] => {
        try {
          const url = publicHttpsUrl(row.url);
          return [{ url: url.href, title: plain(row.title, 280), publisher: url.hostname, status: 'metadata',
            excerpt: plain(row.content, 600) || undefined }];
        } catch { return []; }
      });
    }
    return [];
  }
}
