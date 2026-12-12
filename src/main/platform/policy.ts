export type SearchProvider = 'google' | 'duckduckgo' | 'bing' | 'brave';
export type HttpsMode = 'prefer' | 'only' | 'off';

const searchUrls: Record<SearchProvider, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
};

const controls = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;
const portAddress = /^(?:localhost|[^\s./:]+(?:\.[^\s./:]+)+):\d+(?:[/#?]|$)/iu;
const bareAddress = /^(?:(?:localhost|\[::1\])(?=[:/#?]|$)|[^\s./:]+(?:\.[^\s./:]+)+(?=[:/#?]|$))/iu;

export const searchDestination = (query: string, provider: SearchProvider) =>
  new URL(`${searchUrls[provider]}${encodeURIComponent(query.replace(controls, ' ').trim().slice(0, 4096))}`);

export function httpUrl(raw: unknown): URL | undefined {
  if (typeof raw !== 'string' || raw.length > 8192 || controls.test(raw) || raw.includes('\\')) return;
  try {
    const url = new URL(raw);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url;
  } catch {
    return;
  }
}

export function loopback(url: URL) {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
}

export function addressDestination(value: unknown, provider: SearchProvider = 'google'): URL {
  if (typeof value !== 'string' || value.length > 4096 || controls.test(value) || value.includes('\\')) {
    throw new Error('Enter a valid web address or search.');
  }
  const input = value.trim();
  if (!input) throw new Error('Enter a web address or search.');

  if (!portAddress.test(input) && (/^[a-z][a-z\d+.-]*:/iu.test(input) || input.startsWith('//'))) {
    const destination = httpUrl(input);
    if (!destination || !/^https?:\/\//iu.test(input)) throw new Error('Only HTTP and HTTPS addresses are supported.');
    return destination;
  }
  if (!/\s/u.test(input) && (bareAddress.test(input) || portAddress.test(input))) {
    const destination = httpUrl(`https://${input}`);
    if (!destination) throw new Error('Enter a valid web address.');
    if (loopback(destination)) return new URL(`http://${input}`);
    return destination;
  }
  return searchDestination(input, provider);
}

export function httpsDecision(destination: URL, method: string, mode: HttpsMode, exceptions: Set<string>) {
  if (destination.protocol !== 'http:' || mode === 'off' || loopback(destination)) return {};
  if (mode === 'prefer' && exceptions.has(destination.origin)) return {};
  if (method !== 'GET' && method !== 'HEAD') return { cancel: true as const };

  const secure = new URL(destination.href);
  secure.protocol = 'https:';
  return { redirectURL: secure.href };
}

export function webStoreListing(raw?: unknown): URL {
  if (raw === undefined || raw === '') return new URL('https://chromewebstore.google.com/');
  const url = httpUrl(raw);
  if (url?.origin !== 'https://chromewebstore.google.com') throw new Error('Use a Chrome Web Store listing.');
  // Decode only the localized slug. The ID and path separators must be literal.
  const match = /^\/detail\/(?:([^/]+)\/)?[a-p]{32}\/?$/u.exec(url.pathname);
  let slug = '';
  try { slug = decodeURIComponent(match?.[1] ?? ''); }
  catch { throw new Error('Use a Chrome Web Store listing.'); }
  if (url.pathname !== '/' && (!match || (slug && !/^[\p{L}\p{M}\p{N}_-]+$/u.test(slug)))) {
    throw new Error('Use a Chrome Web Store listing.');
  }
  url.search = '';
  url.hash = '';
  return url;
}

export function websiteDisplayUrl(url: string): string {
  const destination = httpUrl(url);
  if (!destination) return '';
  destination.search = '';
  destination.hash = '';
  return destination.href;
}

// Only ordinary, bounded navigation fields may be reused within this running profile.
// Disk history, extension history and session snapshots still use websiteDisplayUrl.
export function sessionNavigationUrl(raw: string): string {
  const target = httpUrl(raw);
  if (!target) return '';
  if (raw.length > 4096 || /(?:^|\/)(?:auth|oauth2?|signin|login|callback|verify|reset|payment|checkout|invite|session)(?:\/|$)/iu.test(target.pathname)) {
    return websiteDisplayUrl(raw);
  }
  const permitted = /^(?:q|query|search|term|text|keywords?|page|p|id|v|t|product|item|article|doi|pmid|day|year|lang|sort|order|offset|limit|category|filter|topic|section|tab)$/iu;
  const fields = target.search.slice(1).split('&').filter(entry => {
    const [[key, value] = []] = new URLSearchParams(entry);
    return !!key && permitted.test(key) && value !== undefined && value.length <= 512 &&
      !controls.test(value) && !/(?:https?:\/\/|[?&=]|^[\w-]{48,}$)/iu.test(value);
  });
  target.search = fields.join('&');
  if (!/^#[\p{L}\p{N}_.~-]{1,96}$/u.test(target.hash)) target.hash = '';
  return target.href;
}
