import { createHash } from 'node:crypto';
import { lstat, open, opendir, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { BigIntStats } from 'node:fs';
import type { CloudFile, CloudStore } from '../../shared/cloud-sync';

const maxFile = 16 * 1024 * 1024;
const maxFiles = 256;
export const fileName = /^sf1-[a-f0-9]{32}-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-(?:vault|bookmarks|history|passwords|addresses|appearance|zoom|tabs)\.bin$/;
type Failure = 'changed' | 'conflict' | 'missing' | 'storage' | 'quota' | 'invalid' | 'cancelled';
class FolderError extends Error {
  constructor(readonly code: Failure) { super(code); }
}

async function safe<T>(task: () => Promise<T>) {
  try { return await task(); }
  catch (cause) {
    if (cause instanceof FolderError) throw cause;
    // Suppress local usernames, drive letters and paths from OS error messages.
    switch ((cause as NodeJS.ErrnoException)?.code) {
      case 'ENOENT': throw new FolderError('missing');
      case 'EEXIST': throw new FolderError('changed');
      case 'ENOSPC': case 'EDQUOT': throw new FolderError('quota');
      default: throw new FolderError('storage');
    }
  }
}

const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const stat = (file: string) => lstat(file, { bigint: true });
const sameObject = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;
function regular(info: BigIntStats) {
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1n || info.size < 1 || info.size > maxFile)
    throw new FolderError('invalid');
}

// No provider SDK, network traffic, filesystem watcher or background activity.
// The caller supplies only the directory selected in the native picker.
export function folderStore(root: string, signal: AbortSignal): CloudStore {
  if (!path.isAbsolute(root) || root.includes('\0') || root.split(/[\\/]/).includes('..') ||
      (process.platform === 'win32' && (!/^[A-Za-z]:[\\/]/.test(root) || root.slice(2).includes(':'))))
    throw new FolderError('invalid');
  const folder = path.resolve(root);
  if (folder === path.parse(folder).root) throw new FolderError('invalid');

  let original: BigIntStats | undefined;
  function guard() {
    if (signal.aborted) throw new FolderError('cancelled');
  }
  async function checkRoot() {
    guard();
    const volume = path.parse(folder).root;
    let current = volume;
    for (const component of folder.slice(volume.length).split(path.sep)) {
      current = path.join(current, component);
      const info = await stat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new FolderError('invalid');
      if (current === folder) {
        if (original && !sameObject(original, info)) throw new FolderError('changed');
        original = info;
      }
    }
    // A native dialog or TEMP may use a Windows 8.3 alias for the same directory.
    const canonical = await realpath(folder);
    if (!original || path.parse(canonical).root.toLowerCase() !== volume.toLowerCase() ||
        !sameObject(original, await stat(canonical))) throw new FolderError('invalid');
    guard();
  }
  function target(name: string) {
    if (!fileName.test(name)) throw new FolderError('invalid');
    return path.join(folder, name);
  }
  async function readBytes(filename: string) {
    guard();
    const before = await stat(filename);
    regular(before);
    const handle = await open(filename, 'r');
    try {
      const verify = (info: BigIntStats) => {
        regular(info);
        if (!sameObject(before, info) || before.size !== info.size || before.mtimeNs !== info.mtimeNs)
          throw new FolderError('changed');
      };
      verify(await handle.stat({ bigint: true }));
      const data = Buffer.alloc(Number(before.size));
      let offset = 0;
      while (offset < data.length) {
        guard();
        const result = await handle.read(data, offset, data.length - offset, offset);
        if (!result.bytesRead) throw new FolderError('changed');
        offset += result.bytesRead;
      }
      verify(await handle.stat({ bigint: true }));
      verify(await stat(filename));
      guard();
      return data;
    } finally { await handle.close(); }
  }
  async function read(file: CloudFile) {
    await checkRoot();
    const data = await readBytes(target(file.name));
    if (file.name !== file.id || hash(data) !== file.version) throw new FolderError('changed');
    return data;
  }
  async function list() {
    await checkRoot();
    const files: CloudFile[] = [];
    for await (const entry of await opendir(folder)) {
      guard();
      const name = entry.name;
      if (!/^sf1-.*\.bin$/i.test(name)) continue;
      if (!fileName.test(name)) throw new FolderError('conflict');
      if (files.length >= maxFiles) throw new FolderError('invalid');
      const version = hash(await readBytes(target(name)));
      files.push({ name, id: name, version });
    }
    await checkRoot();
    return files.sort((a,b) => a.name.localeCompare(b.name));
  }
  async function write(name: string, data: Buffer, previous?: CloudFile) {
    const dest = target(name);
    // An envelope header is a guard against accidental plaintext. The engine authenticates the bytes.
    if (data.length <= 64 || data.length > maxFile || data.subarray(0, 4).toString('latin1') !== 'SFS1' ||
        (previous && previous.name !== name))
      throw new FolderError('invalid');
    await checkRoot();
    // A single exclusive staging name serializes local writers to this device file.
    // Rename in the same folder also works on removable volumes without hard links.
    const stage = path.join(folder, `.sapifortis-${hash(name.toLowerCase())}.tmp`);
    const temp = await open(stage, 'wx', 0o600);
    let owner: BigIntStats | undefined;
    let moved = false;
    try {
      try {
        owner = await temp.stat({ bigint: true });
        guard();
        await temp.writeFile(data);
        await temp.sync();
      } finally { await temp.close(); }
      if (!(await readBytes(stage)).equals(data)) throw new FolderError('storage');
      await checkRoot();
      if (previous) await read(previous);
      else {
        const existing = await stat(dest).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return undefined;
        });
        if (existing) throw new FolderError('changed');
      }
      if (!sameObject(owner, await stat(stage))) throw new FolderError('changed');
      guard();
      await rename(stage, dest);
      moved = true;
      const file = { name, id: name, version: hash(data) };
      await read(file);
      return file;
    } finally {
      if (!moved && owner) {
        try {
          const remaining = await stat(stage);
          if (sameObject(remaining, owner) && remaining.isFile() && !remaining.isSymbolicLink()) await unlink(stage);
        } catch { /* Preserve the original failure and never remove a foreign staging file. */ }
      }
    }
  }
  return {
    identity: () => safe(async () => { await checkRoot(); return 'folder-v1'; }),
    list: () => safe(list),
    read: file => safe(() => read(file)),
    write: (name, data, previous) => safe(() => write(name, data, previous)),
  };
}
