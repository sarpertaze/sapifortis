export interface ResearchTab { id: string; url: string; title: string; isolated?: boolean }
export interface ResearchBrowserSnapshot {
  profileId: string;
  privateMode: boolean;
  guestMode?: boolean;
  activeId: string;
  tabs: ResearchTab[];
}

export interface Paper {
  url: string;
  title: string;
  doi?: string;
  pmid?: string;
  arxiv?: string;
  authors?: string;
  journal?: string;
  year?: string;
}

export interface ResearchSource extends Paper { id: string }
export interface ResearchNote { id: string; sourceId?: string; quote?: string; text: string }
export interface ResearchSession {
  id: string;
  name: string;
  sourceIds: string[];
  noteIds: string[];
  activeId?: string;
}
export interface ResearchData {
  sources: ResearchSource[];
  notes: ResearchNote[];
  sessions: ResearchSession[];
}
export interface ResearchPreview { token?: string; prompt: string; modelId: string; switchModel?: boolean }
export const RESEARCH_ACTION = 'research.workspace';
export const MAX_EXCERPT = 2400;
export const MAX_SESSION_TABS = 24;
export const MAX_NOTE = 1200;

// Disk history and saved research both omit query strings and fragments.
export function paperUrl(value: string) {
  if (!/^https?:\/\//iu.test(value) || value.length > 4096 || /[\x00-\x1f\x7f\\\u202a-\u202e\u2066-\u2069]/u.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    url.search = '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}

export function paperText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
}

export function findDoi(value: string) {
  const match = /\b10\.\d{4,9}\/[^\s<>"?#]{1,200}/iu.exec(value)?.[0];
  if (!match) return;
  let id = match.replace(/[.,;:\]}]+$/u, '');
  if (id.endsWith(')') && !id.includes('(')) id = id.slice(0, -1);
  return id.endsWith('/') ? undefined : id;
}

export function findPmid(value: string) {
  return /\bPMID\s*[:#]?\s*([1-9]\d{0,8})\b/iu.exec(value)?.[1];
}

export function findArxiv(value: string) {
  return /^(?:arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v\d+)?)(?:\.pdf)?\/?$/iu.exec(value)?.[1];
}

export function tabPaper(tab: ResearchTab): Paper | undefined {
  const url = !tab.isolated && paperUrl(tab.url);
  if (!url) return;
  const { hostname, pathname } = new URL(url);
  let path = pathname;
  try { path = decodeURIComponent(pathname); } catch { /* Keep the escaped path. */ }
  const title = paperText(paperUrl(tab.title) || tab.title, 320) || hostname;
  const pubmed = hostname === 'pubmed.ncbi.nlm.nih.gov' ? /^\/([1-9]\d{0,8})\/?$/u.exec(path)?.[1]
    : hostname === 'www.ncbi.nlm.nih.gov' ? /^\/pubmed\/([1-9]\d{0,8})\/?$/u.exec(path)?.[1] : undefined;
  const arxiv = /^(?:www\.|export\.)?arxiv\.org$/iu.test(hostname) ?
    findArxiv(/^\/(?:abs|pdf|html)\/(.+)$/u.exec(path)?.[1] ?? '') : undefined;
  return { url, title, pmid: pubmed ?? findPmid(title), arxiv, doi: findDoi(path) ?? findDoi(title) };
}

export function citation(paper: Paper) {
  const parts = [paper.authors, paper.title, paper.journal, paper.year].filter(Boolean)
    .map(value => value!.replace(/[.]+$/u, '')).join('. ');
  const references = [paper.doi && 'https://doi.org/' + paper.doi, paper.pmid && 'PMID ' + paper.pmid,
    paper.arxiv && 'arXiv:' + paper.arxiv].filter(Boolean);
  if (!references.includes(paper.url)) references.push(paper.url);
  return parts + '. ' + references.join(' · ');
}

export function bibliography(sources: Paper[]) {
  return sources.map((paper, index) => '[' + (index + 1) + '] ' + citation(paper)).join('\n\n');
}
