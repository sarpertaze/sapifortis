import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { isBraveSearchKey } from '../../shared/research';

const restricted = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) restricted.addSubnet(address, bits);

export function isPublicResearchAddress(address: string): boolean {
  return isIP(address) === 4 && !restricted.check(address);
}

export function researchUrl(value: string): URL {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) throw new Error('Unsafe research destination');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname.length > 253 ||
    !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/iu.test(url.hostname) ||
    !/[a-z]/iu.test(url.hostname.split('.').at(-1) ?? '') || isIP(url.hostname) ||
    /\.(?:local|localhost|internal|test|invalid|example|lan|onion|alt|home|arpa)$/iu.test(url.hostname)) throw new Error('Unsafe research destination');
  url.hash = '';
  return url;
}

export type ResearchFormat = 'json' | 'article' | 'feed';
export const braveSearchApi = 'https://api.search.brave.com/res/v1/web/search';
export const braveSubscriptionHeader = 'X-Subscription-Token';
export type ResearchRead = (target: URL, format: ResearchFormat, signal: AbortSignal, authorize: () => void, braveKey?: string) => Promise<string>;

const accepts: Record<ResearchFormat, readonly string[]> = {
  json: ['application/json', 'application/vnd.crossref-api-message+json'],
  article: ['text/html', 'application/xhtml+xml', 'text/plain'],
  feed: ['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml'],
};

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    if (signal.aborted) cancel();
  });
}

export const researchResponseLimit = 400_000;

export function researchHeaders(format: ResearchFormat, target?: URL, braveKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accepts[format].join(', '),
    'Accept-Encoding': 'identity',
    'User-Agent': 'Sapifortis Browser/1.0.0 (user-initiated local research)',
  };
  if (braveKey === undefined) return headers;
  if (!target || target.origin + target.pathname !== braveSearchApi || target.username || target.password || target.hash ||
    format !== 'json' || !isBraveSearchKey(braveKey)) throw new Error('Unsafe Brave Search request');
  return { ...headers, Accept: 'application/json', [braveSubscriptionHeader]: braveKey };
}

export function verifyResearchResponse(format: ResearchFormat, status: number, headers: Record<string, string | string[] | undefined>, chromiumDecoding = false, brave = false): void {
  const header = (name: string) => {
    const value = headers[name];
    if (Array.isArray(value) && value.length !== 1) throw new Error('The provider returned ambiguous response headers');
    return Array.isArray(value) ? value[0] : value;
  };
  if (brave && (status === 401 || status === 403 || status === 422)) throw new Error('Brave Search rejected the API key or its access');
  if (brave && (status === 402 || status === 429)) throw new Error('Brave Search reached a request rate limit or quota');
  if (status === 429) throw new Error('The provider rate-limited this request');
  if (status >= 300 && status < 400) throw new Error('The provider redirected this request');
  if (status !== 200) throw new Error(`The provider returned HTTP ${status}`);
  const mime = header('content-type')?.split(';')[0].trim().toLowerCase();
  if (!mime || !accepts[format].includes(mime)) throw new Error('The provider returned an unsupported response format');
  const contentLength = header('content-length');
  const encoding = header('content-encoding');
  if (encoding && encoding !== 'identity' && (!chromiumDecoding || !['br', 'gzip', 'deflate', 'zstd'].includes(encoding))) {
    throw new Error('The provider returned an unsupported content encoding');
  }
  if (contentLength && (!/^\d+$/u.test(contentLength) || Number(contentLength) > researchResponseLimit)) {
    throw new Error('The provider response exceeded the research limits');
  }
}

export async function resolveResearchAddress(url: URL, signal: AbortSignal): Promise<string> {
  const addresses = (await abortable(lookup(url.hostname, { all: true, family: 4 }), signal)).map(({ address }) => address);
  if (!addresses.length || addresses.length > 32 || addresses.some((ip) => !isPublicResearchAddress(ip))) {
    throw new Error('The research destination did not resolve to a public IPv4 address');
  }
  signal.throwIfAborted();
  return addresses[0];
}

// The socket connects to the validated address while TLS authenticates the original hostname.
// An isolated connection carries no browser cookies, credentials, proxy settings or referrer.
export const readResearch: ResearchRead = async (target, format, signal, authorize, braveKey) => {
  const url = researchUrl(target.href);
  const headers = researchHeaders(format, url, braveKey);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
  deadline.throwIfAborted();
  authorize();
  const address = await resolveResearchAddress(url, deadline);
  authorize();
  return new Promise((resolve, reject) => {
    const connection = request({
      hostname: address, port: 443, servername: url.hostname, path: url.pathname + url.search,
      checkServerIdentity: (_hostname, certificate) => checkServerIdentity(url.hostname, certificate),
      rejectUnauthorized: true, method: 'GET', agent: false, signal: deadline, maxHeaderSize: 16_384,
      headers: { Host: url.host, ...headers },
    }, (response) => {
      const fail = (message: string) => { reject(new Error(message)); response.destroy(); };
      try { authorize(); verifyResearchResponse(format, response.statusCode ?? 0, response.headers, false, braveKey !== undefined); }
      catch (error) { return fail(error instanceof Error ? error.message : 'The provider could not be reached or read'); }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        try { authorize(); } catch { return fail('AI web research authorization expired'); }
        size += chunk.length;
        if (size > researchResponseLimit) fail('The provider response exceeded the research limits');
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    connection.on('error', reject);
    connection.end();
  });
};
