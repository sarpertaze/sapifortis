import { link, lstat, open, realpath, rename, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { BookmarkSource } from '../shared/contracts';
import { BookmarkFormatError, bookmarkLimits, readBookmarkHtml, readChromiumBookmarkStore } from './bookmark-tree';
import { readSelectedFile } from './document-files';
import type { WindowsResources } from './windows-resources';

export async function readBoundedFile(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size <= 0 || stat.size > limit) throw new Error('File size is outside the allowed range.');
    const bytes = Buffer.allocUnsafe(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('File changed during reading.');
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}

export const bookmarkProfileLocations = {
  chrome: ['Google', 'Chrome', 'User Data'],
  edge: ['Microsoft', 'Edge', 'User Data'],
  brave: ['BraveSoftware', 'Brave-Browser', 'User Data'],
} as const;

export class BookmarkPathError extends Error {
  constructor() { super('Choose an ordinary local file or folder outside a browser profile.'); }
}

export class TransferSourceError extends Error {
  constructor(readonly reason: 'missing' | 'limit' | 'changed' | 'live') {
    super(`Transfer source: ${reason}`);
  }
}

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function checkPath(selected: string, resources: WindowsResources): string {
  const root = path.parse(selected).root;
  const pieces = selected.slice(root.length).split(/[\\/]/u);
  if (!path.isAbsolute(selected) || selected.length > 1024 || /[\u0000-\u001f]/u.test(selected) ||
      pieces.some((part) => part === '.' || part === '..')) throw new BookmarkPathError();
  if (process.platform === 'win32' && (!/^[a-z]:[\\/]$/iu.test(root) || !resources.localDrive?.(root) ||
      pieces.some((part) => /[:<>"|?*]|[. ]$/u.test(part) ||
        /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(?:\.|$)/iu.test(part)))) {
    throw new BookmarkPathError();
  }
  return path.resolve(selected);
}

export async function checkDirectories(directory: string, resources: WindowsResources) {
  const parents: { path: string; identity: string }[] = [];
  const names: string[] = [];
  for (let current = directory; current !== path.dirname(current); current = path.dirname(current)) names.push(current);
  for (const parent of names.reverse()) {
    const stat = await lstat(parent, { bigint: true });
    if (!stat.isDirectory() ||
        (process.platform === 'win32' && !resources.ordinaryPathEntry?.(parent))) throw new BookmarkPathError();
    parents.push({ path: parent, identity: `${stat.dev}:${stat.ino}` });
  }
  const resolved = await lstat(await realpath(directory), { bigint: true });
  if (parents.length && parents.at(-1)?.identity !== `${resolved.dev}:${resolved.ino}`) throw new BookmarkPathError();
  return parents;
}

async function fileStamp(file: string, resources: WindowsResources): Promise<{ stamp: string; size: bigint } | null> {
  try {
    const stat = await lstat(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || (process.platform === 'win32' && !resources.ordinaryPathEntry?.(file))) {
      throw new BookmarkPathError();
    }
    return { stamp: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'), size: stat.size };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

function checkHtmlExtension(file: string): void {
  if (!['.html', '.htm'].includes(path.extname(file).toLowerCase())) throw new BookmarkFormatError('format');
}

export async function inspectBookmarkSource(source: BookmarkSource, selection: string, resources: WindowsResources) {
  const selected = checkPath(selection, resources);
  if (source === 'html') checkHtmlExtension(selected);
  const file = source === 'html' ? selected : path.join(selected, 'Bookmarks');
  await checkDirectories(path.dirname(file), resources);
  const selectedFile = await fileStamp(file, resources);
  if (!selectedFile?.size) throw new BookmarkFormatError('format');
  if (selectedFile.size > BigInt(bookmarkLimits.bytes)) throw new BookmarkFormatError('limit');
  const bytes = await readSelectedFile(file, bookmarkLimits.bytes, 'bookmark');
  await checkDirectories(path.dirname(file), resources);
  if ((await fileStamp(file, resources))?.stamp !== selectedFile.stamp) throw new Error('The selected bookmark file changed.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new BookmarkFormatError('format'); }
  const tree = source === 'html' ? readBookmarkHtml(text) : readChromiumBookmarkStore(text, source);
  return { tree, identity: selectedFile.stamp + ':' + createHash('sha256').update(bytes).digest('hex') };
}

export async function inspectTransferSource(selection: string, maxBytes: number, resources: WindowsResources,
    profileFile?: 'History' | 'places.sqlite') {
  const chosen = checkPath(selection, resources);
  const file = profileFile ? path.join(chosen, profileFile) : chosen;
  const parents = await checkDirectories(path.dirname(file), resources);
  const source = await fileStamp(file, resources);
  if (!source?.size) throw new TransferSourceError('missing');
  if (source.size > BigInt(maxBytes)) throw new TransferSourceError('limit');
  const sidecars = profileFile ? await Promise.all(['-wal', '-journal', '-shm'].map((suffix) =>
    fileStamp(file + suffix, resources))) : [];
  if (sidecars[0] || sidecars[2] || sidecars[1]?.size) throw new TransferSourceError('live');
  return { file, identity: JSON.stringify([source.stamp, parents.map((parent) => parent.identity), sidecars.map((entry) => entry?.stamp)]) };
}

export async function readTransferFile(selection: string, extension: string, maxBytes: number, resources: WindowsResources) {
  if (path.extname(selection).toLowerCase() !== extension) throw new TransferSourceError('missing');
  const before = await inspectTransferSource(selection, maxBytes, resources);
  const bytes = await readSelectedFile(before.file, maxBytes, 'transfer');
  const after = await inspectTransferSource(selection, maxBytes, resources);
  if (after.identity !== before.identity) throw new TransferSourceError('changed');
  return { bytes, identity: before.identity + ':' + createHash('sha256').update(bytes).digest('hex') };
}

export async function inspectTransferDestination(selection: string, resources: WindowsResources, extensions: readonly string[]) {
  const file = checkPath(selection, resources);
  if (!extensions.includes(path.extname(file).toLowerCase())) throw new TransferSourceError('missing');
  const directory = path.dirname(file);
  const parents = await checkDirectories(directory, resources);
  const known = [
    ...Object.values(bookmarkProfileLocations),
    ['Chromium', 'User Data'], ['Mozilla', 'Firefox'], ['Opera Software'], ['Vivaldi', 'User Data'],
    ['LibreWolf'], ['Yandex', 'YandexBrowser', 'User Data'], ['Zen Browser'],
  ];
  for (const base of [process.env.LOCALAPPDATA, process.env.APPDATA]) if (base) {
    for (const browser of known) {
      const root = path.join(base, ...browser);
      const stat = await lstat(root, { bigint: true }).catch((error: unknown) => {
        if (missing(error)) return null;
        throw error;
      });
      if (stat && parents.some((parent) => parent.identity === `${stat.dev}:${stat.ino}`)) throw new BookmarkPathError();
    }
  }
  for (const { path: parent } of parents) {
    for (const marker of ['Bookmarks', 'AccountBookmarks', 'History', 'Local State', 'places.sqlite', 'prefs.js']) {
      const exists = await lstat(path.join(parent, marker)).then(() => true, (error: unknown) => {
        if (missing(error)) return false;
        throw error;
      });
      if (exists) throw new BookmarkPathError();
    }
  }
  return { file, extensions, stamp: (await fileStamp(file, resources))?.stamp ?? null,
    directoryIdentity: parents.map((parent) => parent.identity).join('/') };
}

export async function inspectBookmarkDestination(selection: string, resources: WindowsResources) {
  return inspectTransferDestination(selection, resources, ['.html', '.htm']);
}

export async function writeBookmarkFile(target: Awaited<ReturnType<typeof inspectBookmarkDestination>>, contents: string, resources: WindowsResources,
    stillAuthorized: () => boolean = () => true): Promise<void> {
  return writeTransferFile(target, Buffer.from(contents, 'utf8'), bookmarkLimits.bytes, resources, stillAuthorized);
}

export async function writeTransferFile(target: Awaited<ReturnType<typeof inspectTransferDestination>>, bytes: Buffer,
    maxBytes: number, resources: WindowsResources, stillAuthorized: () => boolean): Promise<void> {
  if (!bytes.length || bytes.length > maxBytes) throw new TransferSourceError('limit');
  const checkTarget = async () => {
    const current = await inspectTransferDestination(target.file, resources, target.extensions);
    if (!stillAuthorized() || current.stamp !== target.stamp || current.directoryIdentity !== target.directoryIdentity) {
      throw new BookmarkPathError();
    }
  };
  await checkTarget();
  const temporary = path.join(path.dirname(target.file), `.sapifortis-transfer-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await checkTarget();
    if (target.stamp === null) await link(temporary, target.file);
    else await rename(temporary, target.file);
    await rm(temporary, { force: true });
    if (!(await readSelectedFile(target.file, maxBytes, 'transfer')).equals(bytes)) {
      throw new Error('The export failed readback.');
    }
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}
