import { bookmarkAddress } from './bookmark-url';

export interface HomeLink { name: string; url: string }
export const defaultHomeLinks: HomeLink[] = [
  { name: 'GitHub', url: 'https://github.com/' },
  { name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { name: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov/' },
  { name: 'arXiv', url: 'https://arxiv.org/' },
];
export const homeLinkLimit = 12;

export function homeLinks(value: unknown): HomeLink[] | undefined {
  if (!Array.isArray(value) || value.length > homeLinkLimit) return;
  const result: HomeLink[] = [];
  for (const row of value) {
    if (!row || typeof row.name !== 'string' || typeof row.url !== 'string') return;
    const name = row.name.trim();
    const input = row.url.trim();
    if (!name || name.length > 48 || !input || input.length > 2048 ||
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name + input) || input.includes('\\')) return;
    try {
      const url = bookmarkAddress(/^[a-z][a-z\d+.-]*:/iu.test(input) ? input : 'https://' + input);
      if (url.length > 2048 || result.some(link => link.url === url)) return;
      result.push({ name, url });
    } catch { return; }
  }
  return result;
}
