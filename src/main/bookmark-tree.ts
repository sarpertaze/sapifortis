import { createHash, randomUUID } from 'node:crypto';
import { parseHTML } from 'linkedom';
import type { AppData, Bookmark, BookmarkFolder, BookmarkSource } from '../shared/contracts';
import { webUrl } from './policy';

export const bookmarkLimits = { bytes: 8 * 1024 * 1024, links: 5000, folders: 1000, depth: 24, inputs: 10_000 };

export type BookmarkNode =
  | { kind: 'link'; name: string; url: string; addedAt: number }
  | { kind: 'folder'; name: string; children: BookmarkNode[] };

export interface BookmarkTree {
  nodes: BookmarkNode[];
  links: number;
  folders: number;
  rejected: number;
}

type BookmarkData = Pick<AppData, 'bookmarks' | 'bookmarkFolders'>;

export class BookmarkFormatError extends Error {
  constructor(readonly reason: 'format' | 'limit') {
    super(reason === 'format' ? 'Unsupported bookmark format.' : 'The bookmark file exceeds the input limits.');
  }
}

const unsafeText = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu;
const safeText = (value: string) => value.replace(unsafeText, ' ');
const urlKey = (folder: string, url: string) => JSON.stringify([folder, url]);
const legacyKey = (name: string) => name ? 'legacy:' + name.toLocaleLowerCase('en-US') : '';
const folderKey = (folder: BookmarkFolder) => folder.id ?? legacyKey(folder.name);

function countedTree(nodes: BookmarkNode[], rejected = 0): BookmarkTree {
  let folders = 0;
  let links = 0;
  function visit(entries: BookmarkNode[]) {
    for (const entry of entries) {
      if (entry.kind === 'link') ++links;
      else { ++folders; visit(entry.children); }
    }
  }
  visit(nodes);
  return { nodes, folders, links, rejected };
}

function allowedLink(input: string): string | null {
  const url = webUrl(input);
  return url && url.length <= 8192 ? url : null;
}

export function readBookmarkHtml(text: string): BookmarkTree {
  if (!/^\s*<!doctype\s+netscape-bookmark-file-1\s*>/iu.test(text)) throw new BookmarkFormatError('format');
  let tags = 0;
  for (let offset = text.indexOf('<'); offset !== -1; offset = text.indexOf('<', offset + 1)) {
    if (++tags > 60_000) throw new BookmarkFormatError('limit');
  }
  const { document } = parseHTML(text);
  const nodes: BookmarkNode[] = [];
  type Folder = Extract<BookmarkNode, { kind: 'folder' }>;
  interface List { children: BookmarkNode[]; depth: number; pending?: Folder }
  const lists = new Map<Element, List>();
  let root = false;
  let count = 0;
  let rejected = 0;
  for (const element of document.querySelectorAll('dl,h3,a')) {
    if (element.closest('script,style,template,svg,iframe,object,noscript')) continue;
    const tag = element.localName;
    const list = element.parentElement?.closest('dl');
    const parent = list ? lists.get(list) : undefined;
    if (tag === 'dl') {
      if (!list && !root) {
        root = true;
        lists.set(element, { children: nodes, depth: 0 });
      } else if (parent?.pending) {
        lists.set(element, { children: parent.pending.children, depth: parent.depth + 1 });
        parent.pending = undefined;
      }
      continue;
    }
    if (!parent) continue;
    if (++count > bookmarkLimits.inputs) throw new BookmarkFormatError('limit');
    parent.pending = undefined;
    const name = safeText(element.textContent ?? '');
    if (tag === 'h3') {
      if (parent.depth >= bookmarkLimits.depth) throw new BookmarkFormatError('limit');
      if (name.length > 100) { ++rejected; continue; }
      const folder: Folder = { kind: 'folder', name, children: [] };
      parent.children.push(folder);
      parent.pending = folder;
      continue;
    }
    const attribute = (name: string) => element.attributes
      .getNamedItem(element.getAttributeNames().find((key) => key.toLowerCase() === name) ?? '')?.value ?? '';
    const url = allowedLink(attribute('href'));
    if (!url || name.length > 1024) { ++rejected; continue; }
    const seconds = attribute('add_date');
    const value = /^\d{1,13}$/u.test(seconds) ? Number(seconds) * 1000 : 0;
    const addedAt = value <= 8_640_000_000_000_000 ? value : 0;
    parent.children.push({ kind: 'link', name, url, addedAt });
  }
  if (!root) throw new BookmarkFormatError('format');
  return countedTree(nodes, rejected);
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw new BookmarkFormatError('format');
  return value as Record<string, unknown>;
}

export function readChromiumBookmarkStore(text: string, source: Exclude<BookmarkSource, 'html'> = 'chrome'): BookmarkTree {
  let decoded: unknown;
  try { decoded = JSON.parse(text); } catch { throw new BookmarkFormatError('format'); }
  const store = record(decoded);
  const roots = record(store.roots);
  const slots = ['bookmark_bar', 'other', 'synced'];
  const ignored = source === 'edge' ? 'workspaces_v2' : null;
  if (store.version !== 1 || !roots.bookmark_bar || !roots.other ||
      Object.keys(roots).some((key) => !slots.includes(key) && key !== ignored)) {
    throw new BookmarkFormatError('format');
  }
  let count = 0;
  let rejected = 0;
  if (ignored && Object.hasOwn(roots, ignored)) {
    const workspace = record(roots[ignored]);
    if (workspace.type !== 'folder' || !Array.isArray(workspace.children)) throw new BookmarkFormatError('format');
    // Edge stores workspace data under this root. Bookmark migration covers only the ordinary bookmark roots.
    if (workspace.children.length) ++rejected;
  }
  function visit(value: unknown, depth: number, root = false): BookmarkNode | null {
    if (++count > bookmarkLimits.inputs || depth > bookmarkLimits.depth + 1) throw new BookmarkFormatError('limit');
    const input = record(value);
    if (typeof input.name !== 'string') throw new BookmarkFormatError('format');
    const name = safeText(input.name);
    if (input.type === 'folder') {
      if (depth > bookmarkLimits.depth) throw new BookmarkFormatError('limit');
      if (!Array.isArray(input.children)) throw new BookmarkFormatError('format');
      const children = input.children.flatMap((child) => visit(child, depth + 1) ?? []);
      if (name.length <= 100) return { kind: 'folder', name, children };
      if (root) throw new BookmarkFormatError('format');
      rejected += countNodes(children) + 1;
      return null;
    }
    if (root || input.type !== 'url' || typeof input.url !== 'string') throw new BookmarkFormatError('format');
    const url = allowedLink(input.url);
    if (!url || name.length > 1024) { ++rejected; return null; }
    const micros = typeof input.date_added === 'string' && /^\d{1,20}$/u.test(input.date_added)
      ? BigInt(input.date_added) : 0n;
    const millis = (micros - 11_644_473_600_000_000n) / 1000n;
    const addedAt = millis >= 0n && millis <= 8_640_000_000_000_000n ? Number(millis) : 0;
    return { kind: 'link', name, url, addedAt };
  }
  return countedTree(slots.flatMap((slot) => Object.hasOwn(roots, slot) ? visit(roots[slot], 1, true) ?? [] : []), rejected);
}

function countNodes(nodes: BookmarkNode[]): number {
  const { folders, links } = countedTree(nodes);
  return folders + links;
}

export function bookmarkRevision(data: BookmarkData): string {
  return createHash('sha256').update(JSON.stringify([data.bookmarks, data.bookmarkFolders])).digest('hex');
}

export function nextBookmarkOrder(data: BookmarkData, profile: string): number {
  let last = 0;
  for (const row of data.bookmarks) if (row.profile === profile) last = Math.max(last, row.order ?? 0);
  for (const row of data.bookmarkFolders) if (row.profile === profile) last = Math.max(last, row.order ?? 0);
  return last + 1;
}

export function mergeBookmarkTree(data: BookmarkData, profile: string, tree: BookmarkTree) {
  const bookmarks = [...data.bookmarks];
  const bookmarkFolders = [...data.bookmarkFolders];
  const siblingFolders = new Map<string, BookmarkFolder[]>();
  const entries = new Set<string>();
  const match = (parent: string | null, name: string) => JSON.stringify([parent, name]);
  for (const folder of bookmarkFolders) if (folder.profile === profile) {
    const key = match(folder.parentId ?? null, folder.name);
    const siblings = siblingFolders.get(key) ?? [];
    siblings.push(folder);
    siblingFolders.set(key, siblings);
  }
  for (const row of bookmarks) if (row.profile === profile) entries.add(urlKey(row.folderId ?? legacyKey(row.folder), row.url));
  let order = nextBookmarkOrder(data, profile);
  let duplicates = 0;
  let capacitySkipped = 0;
  let addedLinks = 0;
  let addedFolders = 0;

  function visit(nodes: BookmarkNode[], parent: BookmarkFolder | null): void {
    const occurrences = new Map<string, number>();
    for (const node of nodes) {
      if (node.kind === 'link') {
        const key = urlKey(parent ? folderKey(parent) : '', node.url);
        if (entries.has(key)) { ++duplicates; continue; }
        if (bookmarks.length >= bookmarkLimits.links) { ++capacitySkipped; continue; }
        entries.add(key);
        bookmarks.push({ id: randomUUID(), profile, url: node.url, title: node.name, folder: parent?.name ?? '',
          folderId: parent?.id, order: order++, addedAt: node.addedAt });
        ++addedLinks;
        continue;
      }
      const key = match(parent?.id ?? null, node.name);
      const seen = occurrences.get(node.name) ?? 0;
      occurrences.set(node.name, seen + 1);
      const siblings = siblingFolders.get(key) ?? [];
      let target = siblings[seen];
      if (target && !target.id && node.children.some((child) => child.kind === 'folder')) {
        const old = target;
        const id = randomUUID();
        target = { ...old, id, parentId: null };
        bookmarkFolders[bookmarkFolders.indexOf(old)] = target;
        siblings[seen] = target;
        for (let index = 0; index < bookmarks.length; index++) {
          const row = bookmarks[index];
          const legacy = legacyKey(old.name);
          if (row.profile !== profile || row.folderId || legacyKey(row.folder) !== legacy) continue;
          bookmarks[index] = { ...row, folderId: id, folder: old.name };
          entries.delete(urlKey(legacy, row.url));
          entries.add(urlKey(id, row.url));
        }
      }
      if (!target) {
        if (bookmarkFolders.length >= bookmarkLimits.folders) { capacitySkipped += 1 + countNodes(node.children); continue; }
        target = { id: randomUUID(), name: node.name, profile, parentId: parent?.id ?? null, order: order++ };
        bookmarkFolders.push(target);
        siblings.push(target);
        siblingFolders.set(key, siblings);
        ++addedFolders;
      }
      visit(node.children, target);
    }
  }
  visit(tree.nodes, null);
  return { bookmarks, bookmarkFolders, addedLinks, addedFolders, duplicates, capacitySkipped };
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/gu, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character] ?? character));

export function writeBookmarkHtml(data: BookmarkData, profile: string): string {
  interface Row { order?: number; html: (depth: number) => void }
  const groups = new Map<string, Row[]>();
  const folders = new Map(data.bookmarkFolders.filter((folder) => folder.profile === profile).map((folder) => [folderKey(folder), folder]));
  const output = ['<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>'];

  function add(parent: string, row: Row) {
    const siblings = groups.get(parent) ?? [];
    siblings.push(row);
    groups.set(parent, siblings);
  }
  function list(parent: string, depth: number) {
    if (depth > bookmarkLimits.depth) throw new BookmarkFormatError('limit');
    const indent = '    '.repeat(depth);
    output.push(indent + '<DL><p>');
    for (const entry of (groups.get(parent) ?? []).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) entry.html(depth + 1);
    output.push(indent + '</DL><p>');
  }
  for (const entry of data.bookmarks) {
    if (entry.profile !== profile || !allowedLink(entry.url)) continue;
    const key = entry.folderId ?? legacyKey(entry.folder);
    if (key && !folders.has(key)) folders.set(key, { profile, name: entry.folder });
    add(key, {
      order: entry.order,
      html: (depth) => output.push('    '.repeat(depth) +
        `<DT><A HREF="${escapeHtml(entry.url)}" ADD_DATE="${Math.floor(entry.addedAt / 1000)}">${escapeHtml(entry.title)}</A>`),
    });
  }
  for (const [key, folder] of folders) add(folder.parentId ?? '', {
    order: folder.order,
    html: (depth) => {
      output.push('    '.repeat(depth) + `<DT><H3>${escapeHtml(folder.name)}</H3>`);
      list(key, depth);
    },
  });
  list('', 0);
  return output.join('\r\n') + '\r\n';
}
