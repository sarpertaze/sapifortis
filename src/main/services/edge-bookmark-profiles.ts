import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

const profileName = /^(?:Default|Profile [1-9]\d{0,5})$/u;
export const MAX_BOOKMARK_FILE_BYTES = 8 * 1024 * 1024;

function missing(error: unknown) {
  return ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '');
}

export function edgeBookmarkRoot() {
  const local = process.env.LOCALAPPDATA;
  return process.platform === 'win32' && local && path.isAbsolute(local)
    ? path.join(local, 'Microsoft', 'Edge', 'User Data') : undefined;
}

export async function edgeBookmarkFile(root: string | undefined, id: unknown) {
  if (!root || typeof id !== 'string' || !profileName.test(id)) return undefined;
  try {
    if (!(await lstat(root)).isDirectory()) return undefined;
    const realRoot = await realpath(root);
    const realParent = await realpath(path.dirname(root));
    if (path.relative(path.join(realParent, path.basename(root)), realRoot)) return undefined;
    const folder = path.join(realRoot, id);
    if (!(await lstat(folder)).isDirectory() || path.relative(folder, await realpath(folder))) return undefined;
    const file = path.join(folder, 'Bookmarks');
    const stat = await lstat(file);
    if (!stat.isFile() || !stat.size || stat.size >= MAX_BOOKMARK_FILE_BYTES || path.relative(file, await realpath(file))) {
      return undefined;
    }
    return { id, name: id, file };
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

export async function edgeBookmarkProfiles(root: string | undefined) {
  if (!root) return [];
  try {
    const profiles = (await readdir(root, { withFileTypes: true }))
      .filter((item) => item.isDirectory() && profileName.test(item.name))
      .map((item) => item.name)
      .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }));
    const found = [];
    for (const id of profiles) {
      const profile = await edgeBookmarkFile(root, id);
      if (profile) found.push({ id: profile.id, name: profile.name });
    }
    return found;
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}
