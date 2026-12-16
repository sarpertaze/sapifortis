import type { AddressSuggestion } from '../../shared/bridge';
import { addressDestination, httpUrl, searchDestination } from '../platform/policy';
import type { Bookmark, Visit } from './data-store';
import { bookmarkAddress } from '../../shared/bookmark-url';

interface Candidate extends AddressSuggestion {
  rank: number;
  time: number;
  exactTitle: boolean;
}

function normalized(value: string, locale: string) {
  return value.normalize('NFKC').toLocaleLowerCase(locale).trim().replace(/\s+/gu, ' ');
}

function folded(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
}

function isSearch(value: string) {
  try {
    return addressDestination(value).href === searchDestination(value, 'google').href;
  } catch {
    return false;
  }
}

export function addressSuggestions(visits: readonly Visit[], bookmarks: readonly Bookmark[], query: string,
  locale: string): AddressSuggestion[] {
  const term = normalized(query, locale);
  if (!term || term.length > 256) return [];
  const terms = folded(term).split(' ');
  const results = new Map<string, Candidate>();

  function add(input: Visit | Bookmark, source: AddressSuggestion['source'], time: number) {
    let target: URL | undefined;
    try { target = source === 'bookmark' ? new URL(bookmarkAddress(input.url)) : httpUrl(input.url); }
    catch { return; }
    if (!target) return;
    if (source === 'history') {
      target.search = '';
      target.hash = '';
    }
    const display = new URL(target);
    display.search = '';
    display.hash = '';
    const title = normalized(input.title, locale);
    const address = normalized(display.host + display.pathname, locale);
    const values = [title, address, address.replace(/^www[.]/u, '')];
    if (/^https?:[/][/]/u.test(term)) values.push(normalized(display.href, locale));
    const fallback = values.map(folded);
    const words = fallback.flatMap(value => value.split(/[^\p{L}\p{N}]+/u));
    const exactTitle = source === 'bookmark' && title === term;
    const exactAddress = address === term || normalized(display.href, locale) === term;
    const rank = exactAddress ? 0 : exactTitle ? 1 : values.some(value => value.startsWith(term)) ? 2 :
      terms.every(token => words.some(word => word.startsWith(token))) ? 3 :
        term.length > 1 && terms.every(token => fallback.some(value => value.includes(token))) ? 4 : -1;
    const prior = results.get(target.href);
    if (rank === -1 && !prior) return;
    if (prior) {
      prior.time = Math.max(prior.time, time);
      if (source === 'bookmark') {
        if (prior.source === 'history' || exactTitle || !prior.exactTitle && rank !== -1 && rank < prior.rank) {
          prior.title = input.title || prior.title;
        }
        prior.source = 'bookmark';
        prior.exactTitle ||= exactTitle;
      }
      if (rank !== -1) prior.rank = Math.min(prior.rank, rank);
      return;
    }
    results.set(target.href, {
      url: target.href, displayUrl: display.href, title: input.title || display.href, source, time, rank,
      exactTitle, defaultMatch: false,
    });
  }
  for (const visit of visits) add(visit, 'history', visit.visitedAt);
  for (const bookmark of bookmarks) add(bookmark, 'bookmark', bookmark.createdAt);

  const ordered = [...results.values()].sort((left, right) => left.rank - right.rank || right.time - left.time ||
    Number(right.source === 'bookmark') - Number(left.source === 'bookmark') || left.url.localeCompare(right.url));
  if (term.length > 1 && ordered[0]?.exactTitle && ordered.filter(item => item.exactTitle).length === 1 && isSearch(query)) {
    ordered[0].defaultMatch = true;
  }
  return ordered.slice(0, 8).map(({ title, url, displayUrl, source, defaultMatch }) => ({ title, url, displayUrl, source, defaultMatch }));
}
