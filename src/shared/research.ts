export const researchDepths = ['quick', 'standard', 'extended', 'deep'] as const;
export type ResearchDepth = typeof researchDepths[number];
export const researchModes = ['offline', 'manual', 'permission', 'automatic'] as const;
export type ResearchMode = typeof researchModes[number];
export const researchProviders = ['wikipedia', 'freeserp', 'brave', 'purili', 'europe-pmc', 'crossref', 'pubmed', 'searxng', 'rss'] as const;
export type ResearchProvider = typeof researchProviders[number];
export const braveSearchDashboard = 'https://api-dashboard.search.brave.com/';
export const braveSearchKeyMaxLength = 256;

export function isBraveSearchKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= braveSearchKeyMaxLength && /^[A-Za-z0-9._~+/=-]{12,256}$/u.test(value);
}

export function containsBraveSearchKey(value: string, key: string): boolean {
  if (value.includes(key) || value.includes(encodeURIComponent(key))) return true;
  try { return decodeURIComponent(value).includes(key); } catch { return false; }
}

export interface ResearchInput { explicit: boolean; depth: ResearchDepth; approvedUrl?: string }
export const researchRequestLimit = 5;

export interface ResearchPreferences {
  mode: ResearchMode;
  provider: ResearchProvider;
  endpoint?: string;
  maxSources: number;
  maxRequests: number;
}

export const defaultResearchPreferences: Readonly<ResearchPreferences> = {
  mode: 'offline', provider: 'wikipedia', maxSources: 5, maxRequests: researchRequestLimit,
};

export function researchEndpoint(value: string): string | undefined {
  if (!value || value.length > 512 || /[\s\u0000-\u001f\u007f]/u.test(value)) return undefined;
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && !url.port
    ? url.href : undefined;
}

export interface ResearchSource {
  id: string;
  url: string;
  title: string;
  provider: ResearchProvider | 'approved-url';
  status: 'read' | 'metadata' | 'unavailable';
  retrievedAt: string;
  publishedAt?: string;
  crawledAt?: string;
  excerpt?: string;
}

export interface ResearchReport {
  mode: ResearchMode;
  sources: ResearchSource[];
  issues: string[];
  requestCount: number;
}
