import { httpUrl } from './policy';

type Mode = 'native' | 'standard' | 'site-specific';
export interface UserAgentRule {
  readonly hostname: string;
  readonly includeSubdomains?: boolean;
  readonly schemes: readonly ('http:' | 'https:')[];
  readonly resourceTypes?: readonly string[];
  readonly mode: 'native' | 'standard';
  readonly reason: string;
  readonly evidence: string;
  readonly validatedAt: string;
  readonly test: string;
}

const defaultRules: readonly UserAgentRule[] = [{
  hostname: 'chatgpt.com',
  schemes: ['https:'],
  resourceTypes: ['mainFrame', 'subFrame'],
  mode: 'native',
  reason: 'Retain native document navigation after a reported HTTP 403 loop. Simplify application requests.',
  evidence: 'Sapifortis 1.2.3 Option C brief, HTTP-only comparison and navigation history',
  validatedAt: '2026-12-22', // Evidence review date, not a new authenticated run.
  test: 'tests/web-compatibility/policy.test.mjs',
}];

// Only recognize the desktop product sequence. Comments and unrelated tokens
// are opaque, and ambiguous, duplicate or malformed product names fail closed.
const product = /\([^()]*\)|[^() \t]+/g;
const electron = /^Electron\/\d+(?:\.\d+){2,3}(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?$/;
const browser = /^SapifortisBrowser\/\d+(?:\.\d+){2,3}$/;
const chrome = /^Chrome\/\d+(?:\.\d+){3}$/;

export function simplifyUserAgent(native: string): string {
  if (typeof native !== 'string' || native.length > 4096 || /[^\t -~]/.test(native) ||
      !/^Mozilla\/5\.0[ \t]+\([^()]+\)[ \t]+/.test(native)) return native;
  let start = -1, end = -1, previous = 0, branded = false, chromium = false;
  for (const match of native.matchAll(product)) {
    const token = match[0];
    if (previous && !/^[ \t]+$/.test(native.slice(previous, match.index))) return native;
    if (token.startsWith('SapifortisBrowser/')) {
      if (branded || !browser.test(token)) return native;
      branded = true;
    } else if (token.startsWith('Chrome/')) {
      if (chromium || !chrome.test(token)) return native;
      chromium = true;
    } else if (token.startsWith('Electron/')) {
      if (start >= 0 || !electron.test(token)) return native;
      start = previous;
      end = match.index + token.length;
    }
    previous = match.index + token.length;
  }
  if (!branded || !chromium || start < 0 || previous !== native.length) return native;
  const tail = native.slice(end).trimStart();
  return native.slice(0, start) + (tail ? ' ' + tail : '');
}

const authority = /^https?:\/\/[^/\\\s?#]/i;
const webResources = new Set([
  'mainFrame', 'subFrame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xhr', 'ping', 'cspReport', 'media', 'other',
]);
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function hostname(url: URL) {
  const host = url.hostname.replace(/\.$/, '');
  return host.startsWith('[') || (host.length <= 253 && dnsName.test(host)) ? host : undefined;
}

function compileRule(rule: UserAgentRule) {
  const url = httpUrl('https://' + rule.hostname);
  const host = url && hostname(url);
  if (!host || /[\s/?#@%\\]/.test(rule.hostname) ||
      (rule.hostname.includes(':') && !rule.hostname.endsWith(']'))) throw new Error('Invalid UA rule host');
  return Object.freeze({
    ...rule, hostname: host, schemes: Object.freeze([...rule.schemes]),
    resourceTypes: rule.resourceTypes && Object.freeze([...rule.resourceTypes]),
  });
}

type Request = Pick<Electron.OnBeforeSendHeadersListenerDetails, 'url' | 'initiatorOrigin' | 'requestHeaders'> &
  { resourceType: string };

export function createUserAgentPolicy(native: string, mode: Mode = 'site-specific', rules = defaultRules) {
  const standard = simplifyUserAgent(native);
  const compiled = rules.map(compileRule);

  function select({ url, resourceType, initiatorOrigin }: Request) {
    if (mode === 'native' || !webResources.has(resourceType) || !authority.test(url)) return native;
    if (initiatorOrigin !== undefined) {
      const origin = authority.test(initiatorOrigin) && httpUrl(initiatorOrigin);
      if (!origin || !hostname(origin)) return native;
    }
    const destination = httpUrl(url);
    const host = destination && hostname(destination);
    if (!host || !destination) return native;
    if (mode === 'site-specific') {
      // Native exceptions take precedence. All other ordinary web traffic
      // uses the same simplified identity, including application requests.
      for (const rule of compiled) {
        if (rule.mode === 'native' && rule.schemes.some(scheme => scheme === destination.protocol) &&
            (!rule.resourceTypes || rule.resourceTypes.includes(resourceType)) &&
            (host === rule.hostname || (rule.includeSubdomains && host.endsWith('.' + rule.hostname)))) return native;
      }
    }
    return standard;
  }

  function apply(details: Request) {
    if (standard === native) return false;
    const headers = details.requestHeaders;
    let key: string | undefined;
    for (const name in headers) {
      if (name.toLowerCase() !== 'user-agent' || !Object.hasOwn(headers, name)) continue;
      if (key) return false;
      key = name;
    }
    if (!key) return false;
    // A redirect may retain our previous header. Re-evaluate its destination
    // without overwriting arbitrary site, extension or debugger overrides.
    const current = headers[key];
    if (current !== native && current !== standard) return false;
    const value = select(details);
    if (current === value) return false;
    headers[key] = value;
    return true;
  }
  return Object.freeze({ native, standard, apply });
}
