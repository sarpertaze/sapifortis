import { randomUUID } from 'node:crypto';
import { bookmarkUrlWithoutCredentials, type Bookmark, type BookmarkFolder } from './data-store.js';
import { httpUrl } from './transport.js';

const MAX = 8 * 1024 * 1024;

function escape(value: string) {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;').replace(/'/gu, '&#39;');
}

function unescape(value: string) {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});/gu, (part) => {
    const key = part.slice(1, -1);
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (Object.hasOwn(named, key)) return named[key]!;
    const numeric = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
    return numeric >= 32 && numeric < 0x110000 && !(numeric >= 0xd800 && numeric <= 0xdfff)
      ? String.fromCodePoint(numeric) : '';
  });
}

export function writeBookmarks(bookmarks: Bookmark[], folders: BookmarkFolder[]) {
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>',
  ];
  const emit = (parent: string | undefined, depth: number) => {
    const indent = '    '.repeat(depth);
    lines.push(`${indent}<DL><p>`);
    for (const item of folders.filter((folder) => folder.parent === parent)) {
      lines.push(`${indent}    <DT><H3 ADD_DATE="${Math.floor(item.createdAt / 1000)}">${escape(item.title)}</H3>`);
      emit(item.id, depth + 1);
    }
    for (const item of bookmarks.filter((bookmark) => bookmark.parent === parent)) {
      lines.push(`${indent}    <DT><A HREF="${escape(bookmarkUrlWithoutCredentials(item.url))}" ADD_DATE="${Math.floor(item.createdAt / 1000)}">${escape(item.title)}</A>`);
    }
    lines.push(`${indent}</DL><p>`);
  };
  emit(undefined, 0);
  const output = lines.join('\n') + '\n';
  if (Buffer.byteLength(output) > MAX) throw new Error('The HTML bookmark file would exceed its size limit.');
  return output;
}

export function readBookmarks(bytes: Buffer, sourceFolder?: string) {
  if (bytes.length > MAX) throw new Error('The bookmark file exceeds 8 MiB.');
  const contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const bookmarks: Bookmark[] = [];
  const folders: BookmarkFolder[] = [];
  const names = new Map<string, string>();
  const now = Date.now();
  let skipped = 0;
  const addFolder = (title: unknown, parent?: string, createdAt = now) => {
    if (folders.length >= 1000 || typeof title !== 'string') throw new Error('The bookmark folder limit was exceeded.');
    const id = randomUUID();
    const label = title.trim().slice(0, 180);
    folders.push({ id, parent, title: label, createdAt });
    names.set(id, parent ? `${names.get(parent)} / ${label}` : label);
    return id;
  };
  const addBookmark = (raw: unknown, title: unknown, parent?: string, createdAt = now) => {
    let target: URL;
    try {
      target = httpUrl(raw);
    } catch {
      skipped++;
      return;
    }
    if (bookmarks.length >= 5000) throw new Error('The bookmark limit was exceeded.');
    bookmarks.push({ id: randomUUID(), url: bookmarkUrlWithoutCredentials(target.href), parent, createdAt,
      title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 512) : target.hostname,
      folder: parent ? (names.get(parent) ?? '').slice(0, 512) : '' });
  };
  if (contents.trimStart().startsWith('{')) {
    const document = JSON.parse(contents) as { version?: number; roots?: Record<string, unknown> };
    if (document.version !== 1 || !document.roots || typeof document.roots !== 'object' || Array.isArray(document.roots)) {
      throw new Error('Choose a bookmarks file with the Chrome, Edge or Brave version 1 schema.');
    }
    type BrowserNode = { type?: string; name?: string; children?: unknown[]; url?: string; date_added?: string };
    const visit = (input: unknown, parent?: string, depth = 0) => {
      if (!input || typeof input !== 'object' || Array.isArray(input) || depth > 24) throw new Error('Invalid bookmark hierarchy.');
      const row = input as BrowserNode;
      const converted = Number(row.date_added) / 1000 - 11_644_473_600_000;
      const timestamp = Number.isSafeInteger(Math.floor(converted)) && converted >= 0 && converted <= now
        ? Math.floor(converted) : now;
      if (row.type === 'url') addBookmark(row.url, row.name, parent, timestamp);
      else if (row.type === 'folder' && Array.isArray(row.children)) {
        const folder = addFolder(row.name ?? 'Bookmarks', parent, timestamp);
        for (const item of row.children) visit(item, folder, depth + 1);
      }
    };
    const parent = sourceFolder ? addFolder(sourceFolder) : undefined;
    for (const root of Object.values(document.roots)) visit(root, parent, parent ? 1 : 0);
  } else {
    if (sourceFolder || !/NETSCAPE-Bookmark-file-1/iu.test(contents.slice(0, 1024))) throw new Error('Choose a supported bookmarks file.');
    const tags = /<(H3|A)\b([^<>]*)>([^<>]*)<\/\1\s*>|<(\/?)DL\b[^<>]*>/giu;
    const stack: Array<string | undefined> = [];
    let pending: string | undefined;
    for (const match of contents.matchAll(tags)) {
      const parent = stack.at(-1);
      if (match[1]) {
        const attrs = match[2] ?? '';
        const rawDate = /\bADD_DATE\s*=\s*["'](\d{1,13})["']/iu.exec(attrs)?.[1];
        const value = rawDate ? Number(rawDate) * 1000 : now;
        const createdAt = Number.isSafeInteger(value) && value >= 0 && value <= now ? value : now;
        const label = unescape(match[3] ?? '');
        if (match[1].toLowerCase() === 'h3') pending = addFolder(label, parent, createdAt);
        else {
          const href = /\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)')/iu.exec(attrs);
          if (href) addBookmark(unescape(href[1] ?? href[2] ?? ''), label, parent, createdAt);
          else skipped++;
        }
      } else if (match[4]) {
        if (!stack.length) throw new Error('The bookmark folder structure is invalid.');
        stack.pop();
      } else {
        if (stack.length >= 25) throw new Error('The bookmark folder structure is too deep.');
        stack.push(pending ?? parent);
        pending = undefined;
      }
    }
    if (stack.length) throw new Error('The bookmark folder structure is incomplete.');
  }
  return { bookmarks, folders, skipped };
}
