import { createHash } from 'node:crypto';
import { websiteDisplayUrl } from '../platform/policy.js';
import { bookmarkUrlWithoutCredentials, MAX_VISITS, type BrowserDataStore } from './data-store.js';

type HistoryItem = { id: string; title: string; url: string; lastVisitTime: number };
type BookmarkNode = {
  id: string;
  title: string;
  syncing: false;
  url?: string;
  parentId?: string;
  index?: number;
  dateAdded?: number;
  children?: BookmarkNode[];
};

const dayMs = 24 * 60 * 60 * 1000;
const rootId = '0';

function historyDate(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 8_640_000_000_000_000) {
    throw new Error('Invalid history search date.');
  }
  return value;
}

function searchable(value: string) {
  return value.normalize('NFC').toLowerCase();
}

export class ExtensionLibrary {
  constructor(private readonly data: BrowserDataStore) {}

  handle(owner: { profileId: string; privateMode: boolean }, method: string, args: unknown[]) {
    if (owner.privateMode) throw new Error('Extension library access requires a regular profile.');
    if (method === 'history.search' && args.length === 1) return this.searchHistory(owner.profileId, args[0]);
    if (method === 'bookmarks.get' && args.length === 1) return this.getBookmarks(owner.profileId, args[0]);
    if (method === 'bookmarks.getTree' && args.length === 0) return [this.bookmarkTree(owner.profileId).root];
    throw new Error('Unsupported extension library method or arguments.');
  }

  private searchHistory(profile: string, input: unknown): HistoryItem[] {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid history search.');
    const { text, startTime, endTime, maxResults = 100 } = input as Record<string, unknown>;
    if (typeof text !== 'string' || text.length > 4096 || typeof maxResults !== 'number' ||
      !Number.isSafeInteger(maxResults) || maxResults < 0) throw new Error('Invalid history search.');
    const now = Date.now();
    const start = historyDate(startTime, now - dayMs);
    const end = historyDate(endTime, now);
    const limit = Math.min(maxResults || MAX_VISITS, MAX_VISITS);
    const term = searchable(text);
    const items: HistoryItem[] = [];
    const seen = new Set<string>();
    for (const row of this.data.history(profile, '', MAX_VISITS)) {
      if (row.visitedAt < start || row.visitedAt >= end) continue;
      const url = websiteDisplayUrl(row.url);
      if (!url || seen.has(url)) continue;
      const title = websiteDisplayUrl(row.title) || row.title;
      if (!searchable(`${title} ${url}`).includes(term)) continue;
      seen.add(url);
      const id = createHash('sha256').update(profile).update('\0').update(url).digest('hex');
      items.push({ id, url, title, lastVisitTime: row.visitedAt });
      if (items.length === limit) break;
    }
    return items;
  }

  private bookmarkTree(profile: string) {
    const root: BookmarkNode = { id: rootId, title: '', syncing: false, children: [] };
    const nodes = new Map<string, BookmarkNode>([[rootId, root]]);
    const folders = this.data.folders(profile);
    for (const { id, title, createdAt } of folders) {
      nodes.set(id, { id, title, syncing: false, dateAdded: createdAt, children: [] });
    }
    const attach = (node: BookmarkNode, parentId = rootId) => {
      const parent = nodes.get(parentId) ?? root;
      const children = parent.children!;
      node.parentId = parent.id;
      node.index = children.length;
      children.push(node);
    };
    for (const { id, parent } of folders) attach(nodes.get(id)!, parent);
    for (const item of this.data.bookmarks(profile)) {
      const url = bookmarkUrlWithoutCredentials(item.url);
      const node: BookmarkNode = { id: item.id, url, title: item.title === item.url ? url : item.title,
        dateAdded: item.createdAt, syncing: false };
      attach(node, item.parent);
      nodes.set(node.id, node);
    }
    return { root, nodes };
  }

  private getBookmarks(profile: string, input: unknown): BookmarkNode[] {
    const ids = Array.isArray(input) ? input : [input];
    if (!ids.length || ids.length > 6001 || ids.some((id) => typeof id !== 'string' || id.length > 64 || !id.length)) {
      throw new Error('Invalid bookmark ID or ID list.');
    }
    const { nodes } = this.bookmarkTree(profile);
    return ids.map((id) => {
      const node = nodes.get(id);
      if (!node) throw new Error('Bookmark not found in this profile.');
      const { children: _children, ...entry } = node;
      return entry;
    });
  }
}
